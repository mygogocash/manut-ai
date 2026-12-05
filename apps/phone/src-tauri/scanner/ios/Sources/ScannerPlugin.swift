import AVFoundation
import ScannerCore
import Tauri
import UIKit
import WebKit

/// The page's name for one scan, sent with `scan` and again with `dismiss`.
struct ScanArgs: Decodable {
  let id: String?
}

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
  /// Set when the camera could not be set up. The refusal is answered once the reader has appeared, because UIKit ignores
  /// a dismissal asked for while the reader is still being presented, which would leave a black screen with no way out.
  private var setupFailed = false
  /// Whether the reader has finished appearing. A dismissal asked for before that is ignored by UIKit, so it must wait.
  private var appeared = false
  /// The first answer asked for before the reader appeared (the page's abort can arrive while it is still sliding up). It
  /// is taken once the reader has appeared, so the reader is then dismissed, `onGone` clears the plugin's hold on it, and
  /// the scan is answered exactly once.
  private var early: ScanAnswer?
  /// Called on the main queue once the reader is gone, so the plugin can forget it.
  var onGone: (() -> Void)?
  /// The page's name for this scan, which a dismiss must match.
  let scanId: String

  init(scanId: String, finish: @escaping (ScanAnswer) -> Void) {
    self.scanId = scanId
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
    else { setupFailed = true; return }
    session.addInput(input)
    let output = AVCaptureMetadataOutput()
    guard session.canAddOutput(output) else { setupFailed = true; return }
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
    appeared = true
    if setupFailed { return done(.refused) }
    // A cancel that came while the reader was still being presented is carried out now, and the camera never starts.
    if let early { self.early = nil; return done(early) }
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
    // Not yet on screen: keep the first answer and leave `finish` in place, so nothing is answered or dismissed early.
    if !appeared { early = early ?? answer; return }
    self.finish = nil
    let session = self.session
    // stopRunning blocks, so it runs on the camera's queue; the dismissal and the answer wait for it to return, so the
    // camera is off before the page hears anything.
    queue.async { [weak self] in
      if session.isRunning { session.stopRunning() }
      DispatchQueue.main.async {
        guard let self else { return finish(answer) }
        self.dismiss(animated: true) {
          self.onGone?()
          finish(answer)
        }
      }
    }
  }

  /// Dismisses the reader as a Cancel, for the page's abort.
  func cancel() { done(.cancelled) }
}

/// The page's QR reader (apps/phone/src/scanner.ts). The camera is asked for here, when `scan` is called and not before
/// (a `NSCameraUsageDescription` alone asks nothing). Tauri calls each command on its own queue; the reader is
/// presented and dismissed on the main one.
class ScannerPlugin: Plugin {
  /// The open reader. Held until it is gone (`onGone`), so a later scan can never open a second one behind it.
  private var reader: ScannerViewController?
  /// Scans waiting on the camera permission, by the page's name for them. Touched on the main queue only.
  private var waiting: [String: Invoke] = [:]

  @objc public func scan(_ invoke: Invoke) {
    let scanId = (try? invoke.parseArgs(ScanArgs.self))?.id ?? UUID().uuidString
    DispatchQueue.main.async { [weak self] in self?.begin(invoke, scanId) }
  }

  private func begin(_ invoke: Invoke, _ scanId: String) {
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized: present(invoke, scanId)
    case .notDetermined:
      // Tracked before the question is asked, so an abort while the system's prompt is up answers this scan as
      // cancelled, and the later answer to the prompt cannot open a reader for it.
      waiting[scanId] = invoke
      AVCaptureDevice.requestAccess(for: .video) { granted in
        DispatchQueue.main.async { [weak self] in
          guard let self, let invoke = self.waiting.removeValue(forKey: scanId) else { return }
          if granted { self.present(invoke, scanId) } else { invoke.resolve(Answer(ScanAnswer.refused)) }
        }
      }
    default: invoke.resolve(Answer(ScanAnswer.refused))
    }
  }

  /// Ends the scan the page names, as a Cancel: what the page's abort calls. A name that matches nothing (the scan
  /// already ended, or belongs to another scan) does nothing.
  @objc public func dismiss(_ invoke: Invoke) {
    let scanId = (try? invoke.parseArgs(ScanArgs.self))?.id
    DispatchQueue.main.async { [weak self] in
      guard let self, let scanId else { return }
      if let pending = self.waiting.removeValue(forKey: scanId) {
        pending.resolve(Answer(ScanAnswer.cancelled))
      } else if let reader = self.reader, reader.scanId == scanId {
        reader.cancel()
      }
    }
    invoke.resolve()
  }

  /// Runs on the main queue.
  private func present(_ invoke: Invoke, _ scanId: String) {
    // One reader at a time: a second call while one is open is a cancel of the second.
    guard reader == nil,
      let top = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController }).first
    else { return invoke.resolve(Answer(ScanAnswer.cancelled)) }
    var presenter = top
    while let next = presenter.presentedViewController { presenter = next }
    let reader = ScannerViewController(scanId: scanId) { answer in invoke.resolve(Answer(answer)) }
    reader.onGone = { [weak self] in self?.reader = nil }
    self.reader = reader
    presenter.present(reader, animated: true)
  }
}

@_cdecl("init_plugin_scanner")
public func initPlugin() -> Plugin {
  ScannerPlugin()
}
