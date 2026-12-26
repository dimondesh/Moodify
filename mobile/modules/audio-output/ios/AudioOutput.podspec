Pod::Spec.new do |s|
  s.name           = 'AudioOutput'
  s.version        = '1.0.0'
  s.summary        = 'The system picker of headphones and speakers'
  s.author         = 'Moodify'
  s.homepage       = 'https://github.com/dimondesh/Moodify'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.source_files   = '**/*.swift'

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
