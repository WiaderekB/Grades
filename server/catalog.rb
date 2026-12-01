require 'yaml'
require 'json'

module GradesCatalog
  module_function

  def check(condition, message)
    raise ArgumentError, message unless condition
  end

  def key?(s)
    s.is_a?(String) && s.match?(/\A[A-Za-z0-9_-]{1,80}\z/) && !%w[__proto__ constructor prototype toString valueOf hasOwnProperty].include?(s)
  end

  def label?(s)
    s.is_a?(String) && !s.strip.empty?
  end

  def number?(n)
    n.is_a?(Numeric) && n.finite? && n >= 0
  end

  def steps!(rows, label)
    check(rows.is_a?(Array) && !rows.empty?, "Brakuje tabeli #{label}.")
    rows.each { |r| check(r.is_a?(Array) && number?(r[0]) && number?(r[1]), "Błędny wiersz: #{label}.") }
    check(rows.each_cons(2).all? { |a,b| a[0] < b[0] && a[1] <= b[1] }, "Progi #{label} muszą rosnąć.")
  end

  def compile(text)
    c = YAML.safe_load(text)
    check(c.is_a?(Hash) && label?(c['name']) && label?(c['code']), 'Podaj code i name przedmiotu.')
    c['sources'] ||= []
    %w[sources notes].each { |k| check((c[k] || []).is_a?(Array) && (c[k] || []).all? { |s| label?(s) }, "Błędne pole #{k}.") }
    groups = c['groups']
    check(groups.is_a?(Array) && !groups.empty?, 'Przedmiot wymaga przynajmniej jednej grupy.')
    group_ids = groups.map { |g| g.fetch('id') }
    check(group_ids.uniq == group_ids && group_ids.all? { |k| key?(k) }, 'Identyfikatory grup muszą być poprawne i unikalne.')
    counters = c['counters'] || []
    counters.each { |k,n,m| check(key?(k) && label?(n) && (m.nil? || number?(m)), 'Niepoprawny licznik.') }
    counter_ids = counters.map(&:first)
    check(counter_ids == counter_ids.uniq, 'Powtórzony licznik.')
    keys = []
    groups.each do |g|
      check(label?(g['name']), 'Każda grupa wymaga nazwy.')
      items = (g['items'] || []).map do |k,n,m|
        check(key?(k) && label?(n) && (m.nil? || (number?(m) && m > 0)), "Błędna pozycja w #{g['name']}.")
        {'id'=>k, 'label'=>n, 'max'=>m}
      end
      series = g.delete('seriesList') || []
      series << g.delete('series') if g.key?('series')
      series.each do |s|
        check(key?(s['prefix']) && label?(s['label']) && (1..500).cover?(s.fetch('count')) && s['count'].is_a?(Integer), 'Błędna seria zadań.')
        check(!s.key?('max') || (number?(s['max']) && s['max'] > 0), 'Błędne maksimum serii.')
        if s['factors']
          check(s['max'] && s['factors'].is_a?(Array) && !s['factors'].empty? && s['factors'].all? { |v| label?(v) }, 'Błędne czynniki serii.')
        end
        1.upto(s['count']) { |i| items << {'id'=>"#{s['prefix']}#{i}", 'label'=>"#{s['label']} #{i}", 'max'=>s['max'], 'factors'=>s['factors']}.compact }
      end
      keys.concat(items.map { |i| i['id'] })
      check(keys.size <= 2000, 'Za dużo pozycji w przedmiocie.')
      g['items'] = items
      %w[pool cap].each { |k| check(number?(g[k]) && g[k] > 0, "Błędna pula #{k}.") if g.key?(k) }
      check(g['pool'] ? items.empty? : !items.empty?, 'Grupa wymaga pozycji lub jednej zbiorczej puli.')
      steps!(g['bands'], 'bands') if g['bands']
      if g['zeroWhen']
        z = g['zeroWhen']
        check(counter_ids.include?(z['counter']) && number?(z['above']), 'Błędny warunek zeroWhen.')
      end
    end
    check(keys.uniq == keys, 'Powtórzony identyfikator zadania.')
    grading = YAML.safe_load(File.read(File.expand_path('../config/grading.yml', __dir__)))
    steps!(grading.fetch('scale'), 'scale')
    c['scale'] = grading.fetch('scale')
    c['maximum'] = grading.fetch('maximum')
    c.delete('strictScale')
    c.delete('uncertain')
    (c['uncertain'] || []).each { |lo,hi| check(number?(lo) && number?(hi) && lo < hi, 'Błędny przedział niepewności.') }
    routes = c['routes']
    check(routes.is_a?(Array) && !routes.empty?, 'Podaj co najmniej jedną ścieżkę.')
    check(routes.map { |r| r['id'] }.uniq.size == routes.size, 'Powtórzona ścieżka.')
    routes.each do |r|
      ids = r['groups']
      check(key?(r['id']) && label?(r['name']) && ids.is_a?(Array) && !ids.empty? && ids.uniq == ids && (ids-group_ids).empty?, 'Błędna ścieżka lub grupa.')
      check(!r['pointsMax'] || (number?(r['pointsMax']) && r['pointsMax'] > 0), 'Niepoprawna skala ścieżki.')
      check(!r['fixedGrade'] || number?(r['fixedGrade']), 'Niepoprawna ocena stała.')
      check(!r['unavailableAfter'] || keys.include?(r['unavailableAfter']), 'Nieznany element zamykający ścieżkę.')
      (r['weights'] || {}).each do |id,n|
        g = groups.find { |x| x['id'] == id }
        check(ids.include?(id) && number?(n) && g && (g['cap'] || g['pool'] || g['bands'] || g['items'].all? { |i| i['max'] }), 'Waga wymaga grupy o znanym maksimum.')
      end
      (r['gates'] || []).each do |gate|
        refs = gate['groups'] || [gate['each'] || gate['group']].compact
        check(refs.is_a?(Array) && (refs-ids).empty?, 'Nieznana grupa w warunku zaliczenia.')
        if gate['each']
          g = groups.find { |x| x['id'] == gate['each'] }
          check(number?(gate['fraction']) && gate['fraction'] <= 1 && g['items'].any? && g['items'].all? { |i| i['max'] }, 'Warunek each wymaga maksimów i ułamka 0–1.')
        else
          check(number?(gate['min']) || number?(gate['above']), 'Warunek wymaga min albo above.')
        end
      end
    end
    c
  end
end

if $PROGRAM_NAME == __FILE__
  begin
    raw = STDIN.read
    puts JSON.generate(ARGV.first == 'semesters' ? YAML.safe_load(raw) : GradesCatalog.compile(raw))
  rescue StandardError => e
    warn e.message
    exit 1
  end
end
