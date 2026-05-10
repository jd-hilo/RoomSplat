import ARKit
import AVFoundation
import CoreGraphics
import Foundation
import simd

struct CaptureResult {
    let videoURL: URL
    let posesURL: URL
}

@MainActor
final class ARCaptureManager: NSObject, ObservableObject {
    @Published private(set) var isRecording = false
    @Published private(set) var trackingSummary = "Move slowly to initialize walkthrough tracking."
    @Published private(set) var featurePointCount = 0
    @Published private(set) var recordedFrameCount = 0
    @Published private(set) var trackingIsGood = false
    @Published private(set) var wallPlaneCount = 0
    @Published private(set) var horizontalPlaneCount = 0
    @Published private(set) var detectedPlaneCount = 0

    let session = ARSession()
    private var writer: AVAssetWriter?
    private var writerInput: AVAssetWriterInput?
    private var adaptor: AVAssetWriterInputPixelBufferAdaptor?
    private var captureDirectory: URL?
    private var videoURL: URL?
    private var posesURL: URL?
    private var firstTimestamp: TimeInterval?
    private var frameIndex = 0
    private var poseFrames: [PoseFrame] = []
    private var planeAnchors: [UUID: PlaneAnchorSnapshot] = [:]
    private var lastAcceptedTimestamp: TimeInterval = 0
    private let targetFrameInterval = 1.0 / 30.0

    override init() {
        super.init()
        session.delegate = self
    }

    func startPreview() {
        guard !isRecording, ARWorldTrackingConfiguration.isSupported else { return }
        session.run(makeConfiguration(), options: [.resetTracking, .removeExistingAnchors])
        trackingSummary = "Camera ready. Walk slowly to map the property."
    }

    func start(roomName: String) async throws {
        guard ARWorldTrackingConfiguration.isSupported else {
            throw CaptureError.unsupported
        }

        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("roomsplat-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        captureDirectory = directory
        videoURL = directory.appendingPathComponent("video.mp4")
        posesURL = directory.appendingPathComponent("poses.json")
        firstTimestamp = nil
        frameIndex = 0
        poseFrames = []
        planeAnchors = [:]
        lastAcceptedTimestamp = 0
        featurePointCount = 0
        recordedFrameCount = 0
        trackingSummary = "Initializing ARKit walkthrough tracking..."
        trackingIsGood = false
        wallPlaneCount = 0
        horizontalPlaneCount = 0
        detectedPlaneCount = 0

        isRecording = true
        session.run(makeConfiguration(), options: [.resetTracking, .removeExistingAnchors])
    }

    func stop() async throws -> CaptureResult {
        guard isRecording else {
            throw CaptureError.notRecording
        }

        isRecording = false
        session.pause()

        guard let writer, let writerInput, let videoURL, let posesURL else {
            throw CaptureError.noFrames
        }

        writerInput.markAsFinished()
        await withCheckedContinuation { continuation in
            writer.finishWriting {
                continuation.resume()
            }
        }

        let payload = PosePayload(
            version: 1,
            coordinateSystem: "ARKit worldAlignment.gravity",
            frameCount: poseFrames.count,
            frames: poseFrames,
            planes: Array(planeAnchors.values).sorted { $0.id < $1.id }
        )
        let data = try JSONEncoder.pretty.encode(payload)
        try data.write(to: posesURL, options: .atomic)

        self.writer = nil
        self.writerInput = nil
        self.adaptor = nil

        return CaptureResult(videoURL: videoURL, posesURL: posesURL)
    }

    func cancel() {
        isRecording = false
        session.pause()
        writerInput?.markAsFinished()
        writer?.cancelWriting()
        writer = nil
        writerInput = nil
        adaptor = nil
        if let captureDirectory {
            try? FileManager.default.removeItem(at: captureDirectory)
        }
        captureDirectory = nil
        videoURL = nil
        posesURL = nil
    }

    private func prepareWriterIfNeeded(pixelBuffer: CVPixelBuffer, timestamp: TimeInterval) throws {
        guard writer == nil else { return }
        guard let videoURL else { throw CaptureError.noOutputURL }

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let writer = try AVAssetWriter(outputURL: videoURL, fileType: .mp4)
        let settings: [String: Any] = [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: width,
                AVVideoHeightKey: height,
                AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 45_000_000,
                AVVideoExpectedSourceFrameRateKey: 30,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel
            ]
        ]
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
        input.expectsMediaDataInRealTime = true
        input.transform = CGAffineTransform(rotationAngle: .pi / 2)

        let attributes: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: CVPixelBufferGetPixelFormatType(pixelBuffer),
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height
        ]
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: attributes)

        guard writer.canAdd(input) else { throw CaptureError.writerSetupFailed }
        writer.add(input)
        guard writer.startWriting() else {
            throw writer.error ?? CaptureError.writerSetupFailed
        }
        writer.startSession(atSourceTime: .zero)

        self.writer = writer
        self.writerInput = input
        self.adaptor = adaptor
        self.firstTimestamp = timestamp
    }

    private func makeConfiguration() -> ARWorldTrackingConfiguration {
        let configuration = ARWorldTrackingConfiguration()
        configuration.worldAlignment = .gravity
        configuration.planeDetection = [.horizontal, .vertical]
        configuration.environmentTexturing = .automatic
        if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) {
            configuration.frameSemantics.insert(.sceneDepth)
        }
        return configuration
    }

    private func ingest(frame: ARFrame) {
        guard isRecording else { return }
        updateTrackingQuality(frame)
        guard frame.timestamp - lastAcceptedTimestamp >= targetFrameInterval else { return }

        do {
            let pixelBuffer = frame.capturedImage
            try prepareWriterIfNeeded(pixelBuffer: pixelBuffer, timestamp: frame.timestamp)
            guard let firstTimestamp, let writerInput, let adaptor else { return }
            guard writerInput.isReadyForMoreMediaData else { return }

            let time = CMTime(seconds: frame.timestamp - firstTimestamp, preferredTimescale: 600)
            adaptor.append(pixelBuffer, withPresentationTime: time)
            poseFrames.append(PoseFrame(frame: frame, index: frameIndex, relativeTime: frame.timestamp - firstTimestamp))
            frameIndex += 1
            recordedFrameCount = frameIndex
            lastAcceptedTimestamp = frame.timestamp
        } catch {
            Task { @MainActor in
                self.isRecording = false
            }
            session.pause()
        }
    }

    private func updateTrackingQuality(_ frame: ARFrame) {
        let pointCount = frame.rawFeaturePoints?.points.count ?? 0
        featurePointCount = pointCount

        switch frame.camera.trackingState {
        case .normal:
            trackingIsGood = pointCount >= 120
            trackingSummary = pointCount >= 120
                ? "Tracking strong"
                : "Tracking normal, aim at textured walls, trim, and door frames"
        case .notAvailable:
            trackingIsGood = false
            trackingSummary = "Tracking unavailable"
        case .limited(let reason):
            trackingIsGood = false
            switch reason {
            case .initializing:
                trackingSummary = "Initializing: pan slowly across textured walls and floor edges"
            case .excessiveMotion:
                trackingSummary = "Move slower and avoid fast turns"
            case .insufficientFeatures:
                trackingSummary = "Aim at textured floor, wall edges, trim, and furniture"
            case .relocalizing:
                trackingSummary = "Relocalizing: revisit an area already seen before entering the next space"
            @unknown default:
                trackingSummary = "Tracking limited"
            }
        }
    }

    private func updatePlaneAnchors(_ anchors: [ARAnchor]) {
        for anchor in anchors {
            guard let planeAnchor = anchor as? ARPlaneAnchor else { continue }
            planeAnchors[planeAnchor.identifier] = PlaneAnchorSnapshot(anchor: planeAnchor)
        }
        updatePlaneCounts()
    }

    private func removePlaneAnchors(_ anchors: [ARAnchor]) {
        for anchor in anchors {
            planeAnchors.removeValue(forKey: anchor.identifier)
        }
        updatePlaneCounts()
    }

    private func updatePlaneCounts() {
        let planes = Array(planeAnchors.values)
        detectedPlaneCount = planes.count
        wallPlaneCount = planes.filter { $0.alignment == "vertical" || $0.classification == "wall" }.count
        horizontalPlaneCount = planes.filter { $0.alignment == "horizontal" }.count
    }
}

extension ARCaptureManager: ARSessionDelegate {
    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        Task { @MainActor in
            self.ingest(frame: frame)
        }
    }

    nonisolated func session(_ session: ARSession, didAdd anchors: [ARAnchor]) {
        Task { @MainActor in
            self.updatePlaneAnchors(anchors)
        }
    }

    nonisolated func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) {
        Task { @MainActor in
            self.updatePlaneAnchors(anchors)
        }
    }

    nonisolated func session(_ session: ARSession, didRemove anchors: [ARAnchor]) {
        Task { @MainActor in
            self.removePlaneAnchors(anchors)
        }
    }

    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        Task { @MainActor in
            self.trackingIsGood = false
            self.trackingSummary = error.localizedDescription
            self.isRecording = false
        }
    }

    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        Task { @MainActor in
            self.trackingIsGood = false
            self.trackingSummary = "Camera interrupted. Close other camera apps and reopen RoomSplat."
        }
    }

    nonisolated func sessionInterruptionEnded(_ session: ARSession) {
        Task { @MainActor in
            self.startPreview()
        }
    }
}

enum CaptureError: LocalizedError {
    case unsupported
    case notRecording
    case noFrames
    case noOutputURL
    case writerSetupFailed

    var errorDescription: String? {
        switch self {
        case .unsupported:
            return "ARKit world tracking is not supported on this phone."
        case .notRecording:
            return "Capture is not recording."
        case .noFrames:
            return "No AR frames were recorded."
        case .noOutputURL:
            return "Capture output could not be created."
        case .writerSetupFailed:
            return "Video writer could not start."
        }
    }
}

struct PosePayload: Codable {
    let version: Int
    let coordinateSystem: String
    let frameCount: Int
    let frames: [PoseFrame]
    let planes: [PlaneAnchorSnapshot]
}

struct PlaneAnchorSnapshot: Codable {
    let id: String
    let alignment: String
    let classification: String
    let transform: [Float]
    let center: [Float]
    let extent: [Float]

    init(anchor: ARPlaneAnchor) {
        self.id = anchor.identifier.uuidString
        self.alignment = anchor.alignment.label
        self.classification = anchor.classification.label
        self.transform = anchor.transform.flattened
        self.center = [anchor.center.x, anchor.center.y, anchor.center.z]
        self.extent = [anchor.extent.x, anchor.extent.y, anchor.extent.z]
    }
}

struct PoseFrame: Codable {
    let index: Int
    let timeSeconds: Double
    let cameraTransform: [Float]
    let intrinsics: [Float]
    let imageResolution: [Int]
    let trackingState: String
    let featurePointCount: Int
    let sampledFeaturePoints: [Float]

    init(frame: ARFrame, index: Int, relativeTime: TimeInterval) {
        let featurePoints = frame.rawFeaturePoints?.points ?? []
        let maxSampledPoints = 120
        let sampleStride = max(1, featurePoints.count / maxSampledPoints)
        var sampledFeaturePoints: [Float] = []
        sampledFeaturePoints.reserveCapacity(min(featurePoints.count, maxSampledPoints) * 3)
        var sampledCount = 0
        for pointIndex in stride(from: 0, to: featurePoints.count, by: sampleStride) {
            guard sampledCount < maxSampledPoints else { break }
            let point = featurePoints[pointIndex]
            sampledFeaturePoints.append(point.x)
            sampledFeaturePoints.append(point.y)
            sampledFeaturePoints.append(point.z)
            sampledCount += 1
        }

        self.index = index
        self.timeSeconds = relativeTime
        self.cameraTransform = frame.camera.transform.flattened
        self.intrinsics = frame.camera.intrinsics.flattened3x3
        self.imageResolution = [
            Int(frame.camera.imageResolution.width),
            Int(frame.camera.imageResolution.height)
        ]
        self.trackingState = frame.camera.trackingState.label
        self.featurePointCount = featurePoints.count
        self.sampledFeaturePoints = sampledFeaturePoints
    }
}

extension simd_float4x4 {
    var flattened: [Float] {
        [
            columns.0.x, columns.0.y, columns.0.z, columns.0.w,
            columns.1.x, columns.1.y, columns.1.z, columns.1.w,
            columns.2.x, columns.2.y, columns.2.z, columns.2.w,
            columns.3.x, columns.3.y, columns.3.z, columns.3.w
        ]
    }
}

extension simd_float3x3 {
    var flattened3x3: [Float] {
        [
            columns.0.x, columns.0.y, columns.0.z,
            columns.1.x, columns.1.y, columns.1.z,
            columns.2.x, columns.2.y, columns.2.z
        ]
    }
}

extension ARCamera.TrackingState {
    var label: String {
        switch self {
        case .normal:
            return "normal"
        case .notAvailable:
            return "notAvailable"
        case .limited(let reason):
            return "limited:\(reason)"
        }
    }
}

extension ARPlaneAnchor.Alignment {
    var label: String {
        switch self {
        case .horizontal:
            return "horizontal"
        case .vertical:
            return "vertical"
        @unknown default:
            return "unknown"
        }
    }
}

extension ARPlaneAnchor.Classification {
    var label: String {
        switch self {
        case .none:
            return "none"
        case .wall:
            return "wall"
        case .floor:
            return "floor"
        case .ceiling:
            return "ceiling"
        case .table:
            return "table"
        case .seat:
            return "seat"
        case .window:
            return "window"
        case .door:
            return "door"
        @unknown default:
            return "unknown"
        }
    }
}

extension JSONEncoder {
    static var pretty: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return encoder
    }
}
