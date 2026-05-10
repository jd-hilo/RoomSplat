import ARKit
import SceneKit
import SwiftUI
import UIKit

struct ARPreviewView: UIViewRepresentable {
    let session: ARSession

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView(frame: .zero)
        view.session = session
        view.delegate = context.coordinator
        view.automaticallyUpdatesLighting = true
        view.debugOptions = []
        return view
    }

    func updateUIView(_ uiView: ARSCNView, context: Context) {
        uiView.session = session
    }

    final class Coordinator: NSObject, ARSCNViewDelegate {
        func renderer(_ renderer: SCNSceneRenderer, nodeFor anchor: ARAnchor) -> SCNNode? {
            guard let planeAnchor = anchor as? ARPlaneAnchor else { return nil }
            return makePlaneNode(for: planeAnchor)
        }

        func renderer(_ renderer: SCNSceneRenderer, didUpdate node: SCNNode, for anchor: ARAnchor) {
            guard let planeAnchor = anchor as? ARPlaneAnchor,
                  let planeNode = node.childNode(withName: "plane", recursively: false),
                  let plane = planeNode.geometry as? SCNPlane
            else { return }

            plane.width = CGFloat(planeAnchor.extent.x)
            plane.height = CGFloat(planeAnchor.extent.z)
            planeNode.position = SCNVector3(planeAnchor.center.x, 0, planeAnchor.center.z)
        }

        private func makePlaneNode(for anchor: ARPlaneAnchor) -> SCNNode {
            let container = SCNNode()
            let plane = SCNPlane(width: CGFloat(anchor.extent.x), height: CGFloat(anchor.extent.z))
            let material = SCNMaterial()
            material.diffuse.contents = planeColor(for: anchor).withAlphaComponent(0.24)
            material.isDoubleSided = true
            plane.materials = [material]

            let planeNode = SCNNode(geometry: plane)
            planeNode.name = "plane"
            planeNode.eulerAngles.x = -.pi / 2
            planeNode.position = SCNVector3(anchor.center.x, 0, anchor.center.z)
            container.addChildNode(planeNode)
            return container
        }

        private func planeColor(for anchor: ARPlaneAnchor) -> UIColor {
            switch anchor.classification {
            case .wall:
                return .systemBlue
            case .floor:
                return .systemGreen
            case .ceiling:
                return .systemPurple
            case .table, .seat:
                return .systemOrange
            case .window, .door:
                return .systemCyan
            case .none:
                return anchor.alignment == .vertical ? .systemBlue : .systemTeal
            @unknown default:
                return .systemTeal
            }
        }
    }
}
