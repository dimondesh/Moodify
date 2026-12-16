audio_api = File.dirname(`node --print "require.resolve('react-native-audio-api/package.json', {paths: ['#{__dir__}']})"`.strip)

Pod::Spec.new do |s|
  s.name           = 'WaveView'
  s.version        = '1.0.0'
  s.summary        = 'Native wave analyzer'
  s.author         = 'Moodify'
  s.homepage       = 'https://github.com/dimondesh/Moodify'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.source_files   = '**/*.{h,mm,swift}'

  s.dependency 'ExpoModulesCore'
  s.dependency 'RNAudioAPI'

  # The C++ defines must match RNAudioAPI's: WaveSource.mm reads its classes.
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20',
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) HAVE_ACCELERATE=1',
    'GCC_PREPROCESSOR_DEFINITIONS[config=Debug]' => '$(inherited) HAVE_ACCELERATE=1 DEBUG=1',
    'HEADER_SEARCH_PATHS' => "$(inherited) \"#{audio_api}/common/cpp\"",
  }

  install_modules_dependencies(s)
end
