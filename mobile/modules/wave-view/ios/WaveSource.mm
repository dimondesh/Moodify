#import "WaveSource.h"

#import <React/RCTBridgeModule.h>
#import <React/RCTBridge+Private.h>

#include <audioapi/HostObjects/analysis/AnalyserNodeHostObject.h>
#include <audioapi/core/analysis/AnalyserNode.h>
#include <jsi/jsi.h>

#include <algorithm>
#include <memory>
#include <mutex>

using namespace facebook;

namespace {

/// The host object keeps its node in a protected field with no getter; a member
/// pointer taken in a subclass reads it without patching the library.
struct NodeAccess : audioapi::AudioNodeHostObject {
  static audioapi::AudioNode *get(audioapi::AudioNodeHostObject &host) {
    return host.*(&NodeAccess::audioNode_);
  }
};

std::mutex sourceMutex;

/// Holding the host object keeps the node alive. Never destroyed: nothing
/// should release it while the process exits.
std::shared_ptr<audioapi::AnalyserNodeHostObject> &source() {
  static auto *held = new std::shared_ptr<audioapi::AnalyserNodeHostObject>();
  return *held;
}

} // namespace

@implementation WaveSource

+ (NSInteger)read:(uint8_t *)buffer capacity:(NSInteger)capacity {
  std::lock_guard<std::mutex> lock(sourceMutex);
  auto &host = source();
  if (!host) return 0;
  auto *node = static_cast<audioapi::AnalyserNode *>(NodeAccess::get(*host));
  const auto length = std::min<NSInteger>(node->getFFTSize(), capacity);
  node->getByteTimeDomainData(buffer, static_cast<int>(length));
  return length;
}

@end

@interface RCTBridge (MoodifyJSIRuntime)
- (void *)runtime;
@end

/// `install()` adds `__moodifyAttachWave(analyserHostObject)` to the JS runtime.
/// (A legacy interop module: React Native never calls installJSIBindings on it.)
@interface MoodifyWaveBridge : NSObject <RCTBridgeModule>
@end

@implementation MoodifyWaveBridge

@synthesize bridge = _bridge;

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(install) {
  auto *jsiRuntime = reinterpret_cast<jsi::Runtime *>(self.bridge.runtime);
  if (jsiRuntime == nullptr) return @NO;
  auto &runtime = *jsiRuntime;
  auto attach = jsi::Function::createFromHostFunction(
      runtime,
      jsi::PropNameID::forAscii(runtime, "__moodifyAttachWave"),
      1,
      [](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
        if (count < 1 || !args[0].isObject()) {
          throw jsi::JSError(rt, "__moodifyAttachWave: expected an analyser node");
        }
        auto object = args[0].getObject(rt);
        if (!object.isHostObject<audioapi::AnalyserNodeHostObject>(rt)) {
          throw jsi::JSError(rt, "__moodifyAttachWave: not an analyser node");
        }
        auto host = object.getHostObject<audioapi::AnalyserNodeHostObject>(rt);
        std::lock_guard<std::mutex> lock(sourceMutex);
        source() = std::move(host);
        return jsi::Value::undefined();
      });
  runtime.global().setProperty(runtime, "__moodifyAttachWave", std::move(attach));
  return @YES;
}

@end
