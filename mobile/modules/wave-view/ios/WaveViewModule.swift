import ExpoModulesCore

public class WaveViewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WaveView")

    View(WaveView.self) {
      Prop("active") { (view: WaveView, active: Bool) in view.active = active }
      Prop("fit") { (view: WaveView, fit: Bool) in view.fit = fit }
      Prop("reducedMotion") { (view: WaveView, reduced: Bool) in view.reducedMotion = reduced }
      Prop("color") { (view: WaveView, color: UIColor) in view.color = color }
      Prop("strokeWidth") { (view: WaveView, width: Double) in view.strokeWidth = CGFloat(width) }

      OnViewDidUpdateProps { (view: WaveView) in view.update() }
    }
  }
}
