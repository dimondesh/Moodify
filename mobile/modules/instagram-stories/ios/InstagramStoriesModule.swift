import ExpoModulesCore
import UIKit

public class InstagramStoriesModule: Module {
  public func definition() -> ModuleDefinition {
    Name("InstagramStories")

    // The scheme is in LSApplicationQueriesSchemes (app.json).
    Function("isAvailable") { () -> Bool in
      guard let url = URL(string: "instagram-stories://share") else { return false }
      if Thread.isMainThread { return UIApplication.shared.canOpenURL(url) }
      return DispatchQueue.main.sync { UIApplication.shared.canOpenURL(url) }
    }

    AsyncFunction("share") {
      (sticker: URL, top: String, bottom: String, appId: String, promise: Promise) in
      var components = URLComponents(string: "instagram-stories://share")
      components?.queryItems = [URLQueryItem(name: "source_application", value: appId)]
      guard let url = components?.url else { throw OpenException() }

      // Instagram takes the picture from the pasteboard.
      UIPasteboard.general.setItems(
        [[
          "com.instagram.sharedSticker.stickerImage": try Data(contentsOf: sticker),
          "com.instagram.sharedSticker.backgroundTopColor": top,
          "com.instagram.sharedSticker.backgroundBottomColor": bottom,
        ]],
        options: [.expirationDate: Date().addingTimeInterval(5 * 60)]
      )
      UIApplication.shared.open(url) { opened in
        if opened { promise.resolve() } else { promise.reject(OpenException()) }
      }
    }.runOnQueue(.main)
  }
}

internal final class OpenException: Exception {
  override var reason: String { "Instagram did not open" }
}
