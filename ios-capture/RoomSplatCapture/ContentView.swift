import SwiftUI
import UIKit

struct ContentView: View {
    @StateObject private var capture = ARCaptureManager()
    @StateObject private var uploader = UploadClient()
    @State private var roomName = "Property Walkthrough"
    @State private var pairedOrigin = ""
    @State private var showingScanner = false
    @State private var status = "Scan the desktop QR to pair the walkthrough console."
    private let minimumUploadFrames = 600
    private let targetCaptureFPS = 30

    private var canRecord: Bool {
        !pairedOrigin.isEmpty && !capture.isRecording && !uploader.isUploading
    }

    private var estimatedCaptureSeconds: Int {
        capture.recordedFrameCount / targetCaptureFPS
    }

    private var hasMinimumCapture: Bool {
        capture.recordedFrameCount >= minimumUploadFrames
    }

    var body: some View {
        NavigationStack {
            ZStack {
                RoomSplatColors.backgroundGradient
                    .ignoresSafeArea()

                ScrollView {
                    VStack(spacing: 14) {
                        headerPanel
                        connectionPanel
                        roomNameField
                        ARPreviewView(session: capture.session)
                            .frame(height: 220)
                            .frame(maxWidth: .infinity)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .stroke(RoomSplatColors.cardStroke, lineWidth: 1)
                            )
                        trackingPanel
                        capturePanel
                    }
                    .frame(maxWidth: .infinity, alignment: .top)
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Property Walkthrough")
            .navigationBarTitleDisplayMode(.inline)
            .preferredColorScheme(.dark)
            .tint(RoomSplatColors.accent)
            .onAppear {
                capture.startPreview()
            }
            .onChange(of: capture.isRecording || uploader.isUploading) { _, isActive in
                UIApplication.shared.isIdleTimerDisabled = isActive
            }
            .onDisappear {
                UIApplication.shared.isIdleTimerDisabled = false
            }
            .onOpenURL { url in
                handleQR(url.absoluteString)
            }
            .sheet(isPresented: $showingScanner) {
                QRScannerView { value in
                    handleQR(value)
                    showingScanner = false
                }
            }
        }
    }

    private var headerPanel: some View {
        HStack(spacing: 12) {
            Image(systemName: "viewfinder")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 38, height: 38)
                .background(RoomSplatColors.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

            VStack(alignment: .leading, spacing: 2) {
                Text("RoomSplat")
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(RoomSplatColors.primaryText)
                Text("ARKit property walkthrough capture")
                    .font(.caption)
                    .foregroundStyle(RoomSplatColors.secondaryText)
            }
            Spacer()
        }
        .padding(16)
        .roomsplatCard()
    }

    private var connectionPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Connection")
                .font(.headline)
                .foregroundStyle(RoomSplatColors.primaryText)
            Text(pairedOrigin.isEmpty ? "No console paired" : pairedOrigin)
                .font(.callout.monospaced())
                .foregroundStyle(pairedOrigin.isEmpty ? RoomSplatColors.secondaryText : RoomSplatColors.primaryText)
                .textSelection(.enabled)
            Button {
                showingScanner = true
            } label: {
                Label("Scan Console QR", systemImage: "qrcode.viewfinder")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(RoomSplatColors.accent)
        }
        .padding(16)
        .roomsplatCard()
    }

    private var roomNameField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Property / Area Name")
                .font(.headline)
                .foregroundStyle(RoomSplatColors.primaryText)
            TextField("Main floor walkthrough", text: $roomName)
                .textInputAutocapitalization(.words)
                .padding(12)
                .foregroundStyle(RoomSplatColors.primaryText)
                .background(RoomSplatColors.inputFill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(RoomSplatColors.cardStroke, lineWidth: 1)
                )
        }
        .padding(16)
        .roomsplatCard()
    }

    private var capturePanel: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Capture")
                .font(.headline)
                .foregroundStyle(RoomSplatColors.primaryText)
            Text(status)
                .font(.callout)
                .foregroundStyle(RoomSplatColors.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text("Route: perimeter pass, corners, doorways, halls, stairs, then outdoor areas if needed. Minimum 20 seconds.")
                .font(.caption)
                .foregroundStyle(RoomSplatColors.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)

            if capture.isRecording {
                Button {
                    if hasMinimumCapture {
                        stopAndUpload()
                    }
                } label: {
                    Label(
                        hasMinimumCapture ? "Stop and Upload" : "Keep Walking (\(estimatedCaptureSeconds)s)",
                        systemImage: hasMinimumCapture ? "stop.circle.fill" : "hourglass"
                    )
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(RoomSplatColors.accent)
                .disabled(!hasMinimumCapture)

                Button(role: .destructive) {
                    capture.cancel()
                    status = "Capture cancelled. Start again when tracking is strong and the route is planned."
                } label: {
                    Label("Cancel Capture", systemImage: "xmark.circle")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .tint(.red)
            } else {
                Button {
                    startCapture()
                } label: {
                    Label(uploader.isUploading ? "Uploading..." : "Start Walkthrough Capture", systemImage: "record.circle")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(RoomSplatColors.accent)
                .disabled(!canRecord)
            }

            if let statusURL = uploader.statusURL {
                Link("Open scan status", destination: statusURL)
                    .font(.callout.weight(.semibold))
            }
        }
        .padding(16)
        .roomsplatCard()
    }

    private var trackingPanel: some View {
        HStack(spacing: 10) {
            Circle()
                .fill(capture.trackingIsGood ? RoomSplatColors.success : RoomSplatColors.warning)
                .frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 2) {
                Text(capture.trackingSummary)
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(RoomSplatColors.primaryText)
                Text("\(capture.featurePointCount) feature points | \(capture.recordedFrameCount) saved frames | \(estimatedCaptureSeconds)s")
                    .font(.caption)
                    .foregroundStyle(RoomSplatColors.secondaryText)
                Text("\(capture.wallPlaneCount) walls | \(capture.horizontalPlaneCount) floor/table planes | \(capture.detectedPlaneCount) total planes")
                    .font(.caption)
                    .foregroundStyle(RoomSplatColors.secondaryText)
            }
            Spacer()
        }
        .padding(12)
        .roomsplatCard()
    }

    private func handleQR(_ rawValue: String) {
        guard let origin = URLParser.origin(from: rawValue) else {
            status = "That QR did not contain a web URL."
            return
        }
        pairedOrigin = origin
        uploader.configure(origin: origin)
        status = "Paired. Walk the property slowly with overlap before uploading."
    }

    private func startCapture() {
        Task {
            do {
                try await capture.start(roomName: roomName)
                status = "Recording. Walk every room, hallway, doorway, and outdoor area. Minimum 20 seconds; 3-5 minutes is better for a full property."
            } catch {
                status = error.localizedDescription
            }
        }
    }

    private func stopAndUpload() {
        Task {
            do {
                guard hasMinimumCapture else {
                    status = "Keep walking longer before upload. Capture corners, doorways, halls, stairs, and outdoor areas that matter."
                    return
                }
                let result = try await capture.stop()
                status = "Sending ARKit scan to desktop upload..."
                try await uploader.upload(roomName: roomName, videoURL: result.videoURL, posesURL: result.posesURL)
                status = "Upload accepted. Coverage preview is ready on desktop."
            } catch {
                status = error.localizedDescription
            }
        }
    }
}

private enum RoomSplatColors {
    static let accent = Color(red: 1.0, green: 0.48, blue: 0.08)
    static let backgroundTop = Color(red: 0.08, green: 0.09, blue: 0.10)
    static let backgroundBottom = Color(red: 0.02, green: 0.025, blue: 0.03)
    static let cardFill = Color.white.opacity(0.08)
    static let cardStroke = Color.white.opacity(0.18)
    static let inputFill = Color.white.opacity(0.10)
    static let primaryText = Color.white.opacity(0.96)
    static let secondaryText = Color.white.opacity(0.66)
    static let success = Color(red: 0.18, green: 0.82, blue: 0.52)
    static let warning = Color(red: 1.0, green: 0.66, blue: 0.18)

    static var backgroundGradient: LinearGradient {
        LinearGradient(
            colors: [backgroundTop, backgroundBottom],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
}

private struct RoomSplatCardModifier: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background(RoomSplatColors.cardFill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(RoomSplatColors.cardStroke, lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.22), radius: 18, x: 0, y: 10)
    }
}

private extension View {
    func roomsplatCard() -> some View {
        modifier(RoomSplatCardModifier())
    }
}

enum URLParser {
    static func origin(from rawValue: String) -> String? {
        guard let url = URL(string: rawValue),
              let scheme = url.scheme
        else { return nil }

        if scheme == "roomsplatcapture" {
            let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
            let server = components?.queryItems?.first(where: { $0.name == "server" || $0.name == "origin" })?.value
            return server.flatMap { origin(from: $0) }
        }

        guard let host = url.host else { return nil }
        var components = URLComponents()
        components.scheme = scheme
        components.host = host
        components.port = url.port
        return components.url?.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }
}
