require 'yaml'
require 'json'
require 'fileutils'
require 'digest'

Dir.chdir(File.expand_path('..', __dir__))
require_relative '../server/catalog'
semesters = YAML.safe_load(File.read('config/semesters.yml'))
courses = semesters.flat_map { |s| s.fetch('courses') }.uniq.to_h do |id|
  raise 'Invalid course ID' unless GradesCatalog.key?(id)
  [id, GradesCatalog.compile(File.read("config/courses/#{id}.yml"))]
end

out = 'dist'
FileUtils.mkdir_p(out)
FileUtils.cp_r('web/.', out)
File.write("#{out}/catalog.json", JSON.generate({semesters: semesters, courses: courses}))
assets = Dir.glob("#{out}/**/*").select { |p| File.file?(p) && !p.end_with?('/sw.js','/catalog.json') }.sort
version = Digest::SHA256.hexdigest(assets.map { |p| p + Digest::SHA256.file(p).hexdigest }.join + File.read('scripts/sw.js'))[0, 16]
paths = assets.map { |p| p.delete_prefix('dist') }
File.write("#{out}/sw.js", File.read('scripts/sw.js').sub('__VERSION__', version).sub('__ASSETS__', paths.to_json))
puts "#{courses.size} courses, #{semesters.size} boards → dist/"
