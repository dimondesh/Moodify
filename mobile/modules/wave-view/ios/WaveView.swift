import ExpoModulesCore
import QuartzCore

/// One point per this many pt: the line can't show more detail than that.
private let ptPerPoint: CGFloat = 1
/// The recent peak `fit` scales to falls by half in this many seconds.
private let peakHalfLife = 0.4
/// Near silence stays near flat instead of blowing noise up.
private let minPeak: CGFloat = 0.08
private let maxSamples = 32768

/// The time-domain wave of what plays, one line. The display link runs only
/// while `active` and on screen; otherwise the last shape stays.
/// JS twin (Android): src/components/player/WaveAnalyzer.tsx.
class WaveView: ExpoView {
  var active = false
  var fit = false
  var reducedMotion = false
  var color: UIColor = .white
  var strokeWidth: CGFloat = 1.5

  private let line = CAShapeLayer()
  private var link: CADisplayLink?
  private var samples = [UInt8](repeating: 128, count: maxSamples)
  private var envelope: CGFloat = 0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    isUserInteractionEnabled = false
    line.fillColor = nil
    line.lineJoin = .round
    layer.addSublayer(line)
  }

  func update() {
    line.strokeColor = color.cgColor
    line.lineWidth = strokeWidth
    let run = active && window != nil
    guard run else {
      link?.invalidate()
      link = nil
      return
    }
    if link == nil {
      envelope = 0
      let next = CADisplayLink(target: Tick(self), selector: #selector(Tick.fire(_:)))
      next.add(to: .main, forMode: .common)
      link = next
    }
    // The screen's own rate (120 on ProMotion, which iPhones give only with
    // CADisableMinimumFrameDurationOnPhone); Reduce Motion: 30.
    let screenFps = Float(window?.screen.maximumFramesPerSecond ?? 60)
    let fps = reducedMotion ? 30 : screenFps
    link?.preferredFrameRateRange = CAFrameRateRange(minimum: min(fps, 60), maximum: fps, preferred: fps)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    update()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard line.frame != bounds else { return }
    withoutAnimation {
      line.frame = bounds
      line.contentsScale = traitCollection.displayScale
      // A new size drops the old shape; the next frame draws the wave again.
      let flat = CGMutablePath()
      flat.move(to: CGPoint(x: 0, y: bounds.midY))
      flat.addLine(to: CGPoint(x: bounds.width, y: bounds.midY))
      line.path = flat
    }
  }

  fileprivate func render(_ frame: CFTimeInterval) {
    let width = bounds.width
    guard width > 0 else { return }
    let count = samples.withUnsafeMutableBufferPointer {
      WaveSource.read($0.baseAddress!, capacity: $0.count)
    }
    guard count > 0 else { return }
    let points = max(2, Int((width / ptPerPoint).rounded()))
    let stride = Double(count) / Double(points)
    var scale: CGFloat = 1 / 128
    if fit {
      var peak = 0
      for i in 0..<points {
        peak = max(peak, abs(Int(samples[Int(Double(i) * stride)]) - 128))
      }
      envelope = max(CGFloat(peak) / 128, envelope * CGFloat(pow(0.5, frame / peakHalfLife)))
      scale = 1 / (128 * max(envelope, minPeak))
    }
    let mid = bounds.midY
    // The stroke stays inside the box.
    let reach = mid - strokeWidth / 2
    let path = CGMutablePath()
    for i in 0..<points {
      let v = min(1, max(-1, CGFloat(Int(samples[Int(Double(i) * stride)]) - 128) * scale))
      let point = CGPoint(x: CGFloat(i) * width / CGFloat(points - 1), y: mid + v * reach)
      if i == 0 { path.move(to: point) } else { path.addLine(to: point) }
    }
    withoutAnimation { line.path = path }
  }

  private func withoutAnimation(_ change: () -> Void) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    change()
    CATransaction.commit()
  }
}

/// A display link retains its target: this keeps it from retaining the view.
private final class Tick: NSObject {
  weak var view: WaveView?

  init(_ view: WaveView) {
    self.view = view
  }

  @objc func fire(_ link: CADisplayLink) {
    guard let view else { return link.invalidate() }
    view.render(link.targetTimestamp - link.timestamp)
  }
}
