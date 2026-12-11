import io

p = 'js/edu.js'
s = io.open(p, encoding='utf-8').read()

old = """    var rows = list.map(function (v) {
      var mine = v.module && cur && v.module === cur;
      return '<button type="button" onclick="EDU.playVideo(\\'' + esc(v.youtube_id) + '\\')" class="w-full text-left card p-3 hover:border-amber-400 ' + (mine ? 'border-amber-300' : '') + '">' +
        '<div class="flex items-start gap-2"><span class="shrink-0 mt-0.5 chip ' + (mine ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-600 border border-slate-200') + '">' + (mine ? '이 교시' : (v.role === 'primary' ? '대표' : '보조')) + '</span>' +
        '<div class="min-w-0"><p class="text-[13px] font-bold text-navy-900 leading-snug">' + esc(v.title) + '</p>' +
        '<p class="mt-1 text-[11px] text-slate-500">' + esc(v.channel || '') + (v.duration ? ' · ' + esc(v.duration) : '') + (v.published ? ' · ' + esc(v.published) : '') + '</p>' +
        '<p class="mt-1 text-[11px] text-sky-700 underline">원본 링크 열기</p></div></div></button>';
    }).join('');"""

new = """    var rows = list.map(function (v) {
      var mine = v.module && cur && v.module === cur;
      return '<div class="card p-3 ' + (mine ? 'border-amber-300' : '') + '">' +
        '<div class="flex items-start gap-2">' +
        '<button type="button" onclick="EDU.playVideo(\\'' + esc(v.youtube_id) + '\\')" class="flex-1 min-w-0 text-left">' +
        '<span class="shrink-0 mt-0.5 chip ' + (mine ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-slate-100 text-slate-600 border border-slate-200') + '">' + (mine ? '이 교시' : (v.role === 'primary' ? '대표' : '보조')) + '</span>' +
        '<p class="mt-1 text-[13px] font-bold text-navy-900 leading-snug">' + esc(v.title) + '</p>' +
        '<p class="mt-1 text-[11px] text-slate-500">' + esc(v.channel || '') + (v.duration ? ' · ' + esc(v.duration) : '') + (v.published ? ' · ' + esc(v.published) : '') + '</p>' +
        '</button>' +
        '<a href="' + esc(v.url) + '" target="_blank" rel="noopener" class="shrink-0 chip bg-sky-50 text-sky-700 border border-sky-200" title="유튜브 원본으로 열기">원본 ↗</a>' +
        '</div></div>';
    }).join('');"""

assert old in s
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
