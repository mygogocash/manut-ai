import AVFoundation
import ScannerCore
import Tauri
import UIKit
import WebKit

/// What the page reads: one of the three keys, the others left out (the synthesized encoder skips a nil).
struct Answer: Encodable {
  let text: String?
  let cancelled: Bool?
  let refused: Bool?

  init(_ answer: ScanAnswer) {
    switch answer {
    case .text(let text): (self.text, cancelled, refused) = (text, nil, nil)
    case .cancelled: (text, cancelled, refused) = (nil, true, nil)
    case .refused: (text, cancelled, refused) = (nil, nil, true)
    }
  }
}

/// The full-screen reader: the camera's picture and a Cancel button. It uses AVCaptureSession with
/// AVCaptureMetadataOutput for `.qr` rather than VisionKit's DataScannerViewController: the metadata output runs on every
/// iPhone that runs iOS 17, while DataScannerViewController needs a chip with the Neural Engine and answers
/// `isSupported == false` on the rest (docs/decisions/347-haptics-scanner.md). No frame is kept or sent: the metadata
/// output gives back decoded text only, and nothing here records, saves or shows a frame to anything but the preview.
final class ScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
  private let session = AVCaptureSession()
  private let preview = AVCaptureVideoPreviewLayer()
  private let queue = DispatchQueue(label: "co.gogocash.gogocode.scanner")
  private var finish: ((ScanAnswer) -> Void)?

  init(finish: @escaping (ScanAnswer) -> Void) {
    self.finish = finish
    super.init(nibName: nil, bundle: nil)
    modalPresentationStyle = .fullScreen
  }

  required init?(coder: NSCoder) { fatalError("not from a storyboard") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    guard let device = AVCaptureDevice.default(for: .video),
      let input = try? AVCaptureDeviceInput(device: device),
      session.canAddInput(input)
    else { return done(.refused) }
    session.addInput(input)
    let output = AVCaptureMetadataOutput()
    guard session.canAddOutput(output) else { return done(.refused) }
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: .main)
    // Only QR: the other symbologies are never decoded, so nothing else on a shelf or a screen is ever read.
    output.metadataObjectTypes = [.qr]

    preview.session = session
    preview.videoGravity = .resizeAspectFill
    view.layer.addSublayer(preview)

    let cancel = UIButton(type: .system)
    cancel.setTitle(NSLocalizedString("Cancel", comment: "The reader's button"), for: .normal)
    cancel.setTitleColor(.white, for: .normal)
    cancel.titleLabel?.font = .preferredFont(forTextStyle: .headline)
    cancel.accessibilityLabel = NSLocalizedString("Cancel", comment: "The reader's button")
    cancel.addAction(UIAction { [weak self] _ in self?.done(.cancelled) }, for: .touchUpInside)
    cancel.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(cancel)
    NSLayoutConstraint.activate([
      cancel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
      cancel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 20),
      cancel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      cancel.widthAnchor.constraint(greaterThanOrEqualToConstant: 44),
    ])
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    preview.frame = view.bounds
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    // startRunning blocks, so it is off the main queue.
    queue.async { [session] in if !session.isRunning { session.startRunning() } }
  }

  func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
    let codes = objects.map { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
    if let text = ScanRules.firstAcceptable(codes) { done(.text(text)) }
  }

  /// The one way out, taken at most once: the camera stops before the answer goes anywhere.
  func done(_ answer: ScanAnswer) {
    guard let finish else { return }
    self.finish = nil
    let session = self.session
    queue.async { if session.isRunning { session.stopRunning() } }
    dismiss(animated: true) { finish(answer) }
  }

  /// Dismisses the reader as a Cancel, for the page's abort.
  func cancel() { done(.cancelled) }
}

/// The page's QR reader (apps/phone/src/scanner.ts). The camera is asked for here, when `scan` is called and not before
/// (a `NSCameraUsageDescription` alone asks nothing). Tauri calls each command on its own queue; the reader is
/// presented and dismissed on the main one.
class ScannerPlugin: Plugin {
  private weak var reader: ScannerViewController?

  @objc public func scan(_ invoke: Invoke) {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: present(invoke)
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { granted in
        if granted { self.present(invoke) } else { invoke.resolve(Answer(ScanAnswer.refused)) }
      }
    default: invoke.resolve(Answer(ScanAnswer.refused))
    }
  }

  /// Dismisses an open reader as a Cancel: what the page's abort calls.
  @objc public func dismiss(_ invoke: Invoke) {
    DispatchQueue.main.async { [weak self] in self?.reader?.cancel() }
    invoke.resolve()
  }

  private func present(_ invoke: Invoke) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      // One reader at a time: a second call while one is open is a cancel of the second.
      guard self.reader == nil,
        let top = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController }).first
      else { return invoke.resolve(Answer(ScanAnswer.cancelled)) }
      var presenter = top
      while let next = presenter.presentedViewController { presenter = next }
      let reader = ScannerViewController { answer in invoke.resolve(Answer(answer)) }
      self.reader = reader
      presenter.present(reader, animated: true)
    }
  }
}

@_cdecl("init_plugin_scanner")
public func initPlugin() -> Plugin {
  ScannerPlugin()
}
