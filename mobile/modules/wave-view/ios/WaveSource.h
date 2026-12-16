#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// The analyser JS attached, as seen from Swift.
@interface WaveSource : NSObject

/// Fills `buffer` with the latest time-domain bytes (128 = silence) and returns
/// how many; 0 while no analyser is attached. Main thread only.
+ (NSInteger)read:(uint8_t *)buffer capacity:(NSInteger)capacity;

@end

NS_ASSUME_NONNULL_END
