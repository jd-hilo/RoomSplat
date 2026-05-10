import Foundation
import UIKit

@MainActor
final class UploadClient: ObservableObject {
    @Published private(set) var isUploading = false
    @Published private(set) var statusURL: URL?

    private var origin = ""

    func configure(origin: String) {
        self.origin = origin
        self.statusURL = nil
    }

    func upload(roomName: String, videoURL: URL, posesURL: URL) async throws {
        guard !origin.isEmpty, let endpoint = URL(string: "\(origin)/api/scans") else {
            throw UploadError.notPaired
        }

        isUploading = true
        defer { isUploading = false }

        let backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "RoomSplat Upload")
        defer {
            if backgroundTask != .invalid {
                UIApplication.shared.endBackgroundTask(backgroundTask)
            }
        }

        let boundary = "RoomSplatBoundary-\(UUID().uuidString)"
        let multipartURL = try MultipartFileBuilder(boundary: boundary)
            .field(name: "roomName", value: roomName.isEmpty ? "Room" : roomName)
            .field(name: "sourceType", value: "arkit_capture")
            .file(name: "video", filename: "room-capture.mp4", mimeType: "video/mp4", url: videoURL)
            .file(name: "poses", filename: "poses.json", mimeType: "application/json", url: posesURL)
            .finalize()
        defer { try? FileManager.default.removeItem(at: multipartURL) }

        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 900
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        if let bodySize = try FileManager.default.attributesOfItem(atPath: multipartURL.path)[.size] as? NSNumber {
            request.setValue(bodySize.stringValue, forHTTPHeaderField: "Content-Length")
        }

        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 900
        configuration.timeoutIntervalForResource = 3600
        configuration.waitsForConnectivity = true
        configuration.allowsCellularAccess = true
        configuration.allowsExpensiveNetworkAccess = true
        configuration.allowsConstrainedNetworkAccess = true

        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.upload(for: request, fromFile: multipartURL)
        } catch let error as URLError where error.code == .timedOut {
            throw UploadError.timedOut
        }

        guard let http = response as? HTTPURLResponse else {
            throw UploadError.badResponse
        }
        guard (200..<300).contains(http.statusCode) else {
            let message = String(data: data, encoding: .utf8) ?? "Upload failed"
            throw UploadError.server(message)
        }

        if let payload = try? JSONDecoder().decode(UploadResponse.self, from: data) {
            statusURL = URL(string: "\(origin)/projects/\(payload.project.id)/status")
        }
    }
}

struct UploadResponse: Codable {
    let project: UploadProject
}

struct UploadProject: Codable {
    let id: String
}

enum UploadError: LocalizedError {
    case notPaired
    case badResponse
    case timedOut
    case server(String)

    var errorDescription: String? {
        switch self {
        case .notPaired:
            return "Scan the RoomSplat desktop QR first."
        case .badResponse:
            return "The server returned an invalid upload response."
        case .timedOut:
            return "Upload timed out. Keep the app open on the same Wi-Fi network and try a shorter first capture."
        case .server(let message):
            return message
        }
    }
}

final class MultipartFileBuilder {
    private let boundary: String
    private let url: URL
    private let handle: FileHandle

    init(boundary: String) throws {
        self.boundary = boundary
        self.url = FileManager.default.temporaryDirectory
            .appendingPathComponent("roomsplat-upload-\(UUID().uuidString).multipart")
        FileManager.default.createFile(atPath: url.path, contents: nil)
        self.handle = try FileHandle(forWritingTo: url)
    }

    func field(name: String, value: String) throws -> MultipartFileBuilder {
        try write("--\(boundary)\r\n")
        try write("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n")
        try write("\(value)\r\n")
        return self
    }

    func file(name: String, filename: String, mimeType: String, url: URL) throws -> MultipartFileBuilder {
        try write("--\(boundary)\r\n")
        try write("Content-Disposition: form-data; name=\"\(name)\"; filename=\"\(filename)\"\r\n")
        try write("Content-Type: \(mimeType)\r\n\r\n")

        let input = try FileHandle(forReadingFrom: url)
        defer { try? input.close() }
        while true {
            let chunk = try input.read(upToCount: 1_048_576)
            guard let chunk, !chunk.isEmpty else { break }
            try handle.write(contentsOf: chunk)
        }

        try write("\r\n")
        return self
    }

    func finalize() throws -> URL {
        try write("--\(boundary)--\r\n")
        try handle.close()
        return url
    }

    private func write(_ string: String) throws {
        try handle.write(contentsOf: Data(string.utf8))
    }
}
