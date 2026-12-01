require 'yaml'
require 'json'
require 'fileutils'
require 'digest'

Dir.chdir(File.expand_path('..', __dir__))
def config(path)
  YAML.safe_load(File.read(path))
end

semesters = config('config/semesters.yml')
courses = {}
semesters.each do |semester|
  semester.fetch('courses').each do |id|
    raise "Invalid course key #{id}" unless id.match?(/\A[a-z0-9_-]+\z/)
    next if courses.key?(id)
    course = config("config/courses/#{id}.yml")
    groups = course.fetch('groups')
    keys = []
    groups.each do |group|
      rows = group.delete('items') || []
      items = rows.map { |key, label, max| {'id' => key, 'label' => label, 'max' => max} }
      series = group.delete('seriesList') || []
      series << group.delete('series') if group.key?('series')
      series.each do |s|
        1.upto(s.fetch('count')) do |n|
          items << {'id' => "#{s.fetch('prefix')}#{n}", 'label' => "#{s.fetch('label')} #{n}",
                    'max' => s['max'], 'factors' => s['factors']}.compact
        end
      end
      keys.concat(items.map { |i| i['id'] })
      group['items'] = items
    end
    group_ids = groups.map { |g| g.fetch('id') }
    raise "Duplicate IDs in #{id}" unless keys.uniq == keys && group_ids.uniq == group_ids
    course.fetch('routes').each do |route|
      raise "Unknown group in #{id}" unless (route.fetch('groups') - group_ids).empty?
    end
    courses[id] = course
  end
end

out = 'dist'
FileUtils.mkdir_p(out)
FileUtils.cp_r('web/.', out)
File.write("#{out}/catalog.json", JSON.generate({semesters: semesters, courses: courses}))
assets = Dir.glob("#{out}/**/*").select { |p| File.file?(p) && !p.end_with?('/sw.js') }.sort
version = Digest::SHA256.hexdigest(assets.map { |p| p + Digest::SHA256.file(p).hexdigest }.join + File.read('scripts/sw.js'))[0, 16]
paths = assets.map { |p| p.delete_prefix('dist') }
File.write("#{out}/sw.js", File.read('scripts/sw.js').sub('__VERSION__', version).sub('__ASSETS__', paths.to_json))
puts "#{courses.size} courses, #{semesters.size} boards → dist/"
