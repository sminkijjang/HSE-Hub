import io

p = 'js/edu.js'
s = io.open(p, encoding='utf-8').read()

old1 = """            '<button onclick="EDU.pptxAll()" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-[11.5px]">📊 전체 교안 PPT (.pptx)</button>' +"""
new1 = """            '<button onclick="EDU.pptxAll()" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-[11.5px]">📊 전체 교안 PPT (.pptx)</button>' +
            '<button onclick="EDU.openVideos(\\'' + esc(c.id) + '\\')" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-[11.5px]">🎬 공단 공식 영상 ' + (c.video_count || 0) + '편</button>' +"""
assert old1 in s
s = s.replace(old1, new1)

old2 = """    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2"><p class="who">🎙️ 강사 해설</p>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div>' +"""
new2 = """    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2 flex-wrap"><p class="who">🎙️ 강사 해설</p>' +
      '<div class="flex items-center gap-1.5">' +
      '<button onclick="EDU.openVideos()" class="chip bg-white/10 text-amber-200 border border-white/20" title="안전보건공단 공식 영상 보기">🎬 공단 영상 보기</button>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div></div>' +"""
assert old2 in s
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
