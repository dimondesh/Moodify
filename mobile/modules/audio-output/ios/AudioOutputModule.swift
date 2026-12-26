import AVFoundation
import AVKit
import ExpoModulesCore

public class AudioOutputModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("AudioOutput")

    Events("onChange")

    Function("getName") { () -> String? in
      let output = AVAudioSession.sharedInstance().currentRoute.outputs.first
      guard let output, output.portType != .builtInSpeaker, output.portType != .builtInReceiver
      else { return nil }
      return output.portName
    }

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil
      ) { [weak self] _ in self?.sendEvent("onChange") }
    }

    OnStopObserving { self.stop() }
    OnDestroy { self.stop() }

    View(RoutePickerView.self) {
      Prop("label") { (view: RoutePickerView, label: String) in
        view.setLabel(label)
      }
    }
  }

  private func stop() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
  }
}

/// Apple's button, invisible: the app draws its own under it.
class RoutePickerView: ExpoView {
  private let picker = AVRoutePickerView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    picker.tintColor = .clear
    picker.activeTintColor = .clear
    picker.prioritizesVideoDevices = false
    addSubview(picker)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    picker.frame = bounds
  }

  func setLabel(_ label: String) {
    picker.isAccessibilityElement = true
    picker.accessibilityTraits = .button
    picker.accessibilityLabel = label
  }
}
