import io

# ---- edu.html: keep their cache-busting version, bump once more
p = 'edu.html'
s = io.open(p, encoding='utf-8').read()
s = s.replace("""<<<<<<< HEAD
<script src="js/edu.js?v=20261211-23"></script>
=======
<script src="js/edu.js?v=20261211-31"></script>
>>>>>>> 9515900 (feat(edu): 공단 영상 연결 + 스토리텔링 대본 전수 개고 + 사진·도해 정합 + 가독성/표 맞춤)""",
"""<script src="js/edu.js?v=20261211-32"></script>""")
io.open(p, 'w', encoding='utf-8').write(s)

# ---- js/edu.js: merge both features
p = 'js/edu.js'
s = io.open(p, encoding='utf-8').read()

s = s.replace("""<<<<<<< HEAD
    var chunks = hasNarr ? narrationChunks(sl.narration) : [];
    var narrBody = hasNarr
      ? '<p class="narr-body" id="narrText">' + chunks.map(function (c, i) {
          return '<span class="narr-chunk" data-chunk="' + i + '">' + esc(c) + '</span>';
        }).join(' ') + '</p>'
      : '<p class="narr-body text-slate-400" id="narrText">이 슬라이드에는 강사 해설 음성이 없습니다. 화면의 확인 퀴즈를 풀어 주세요.</p>';
    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2"><p class="who">🎙️ 강사 해설</p>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div>' +
      narrBody + '</div>';
=======
    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2 flex-wrap"><p class="who">🎙️ 강사 해설</p>' +
      '<div class="flex items-center gap-1.5">' +
      '<button onclick="EDU.openVideos()" class="chip bg-white/10 text-amber-200 border border-white/20" title="안전보건공단 공식 영상 보기">🎬 공단 영상 보기</button>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div></div>' +
      (hasNarr ? '<p class="narr-body" id="narrText">' + esc(sl.narration) + '</p>'
        : '<p class="narr-body text-slate-400" id="narrText">이 슬라이드에는 강사 해설 음성이 없습니다. 화면의 확인 퀴즈를 풀어 주세요.</p>') + '</div>';
>>>>>>> 9515900 (feat(edu): 공단 영상 연결 + 스토리텔링 대본 전수 개고 + 사진·도해 정합 + 가독성/표 맞춤)""",
"""    var chunks = hasNarr ? narrationChunks(sl.narration) : [];
    var narrBody = hasNarr
      ? '<p class="narr-body" id="narrText">' + chunks.map(function (c, i) {
          return '<span class="narr-chunk" data-chunk="' + i + '">' + esc(c) + '</span>';
        }).join(' ') + '</p>'
      : '<p class="narr-body text-slate-400" id="narrText">이 슬라이드에는 강사 해설 음성이 없습니다. 화면의 확인 퀴즈를 풀어 주세요.</p>';
    var narr = '<div class="narr mt-3" id="narrBox"><div class="flex items-center justify-between gap-2 flex-wrap"><p class="who">🎙️ 강사 해설</p>' +
      '<div class="flex items-center gap-1.5">' +
      '<button onclick="EDU.openVideos()" class="chip bg-white/10 text-amber-200 border border-white/20" title="안전보건공단 공식 영상 보기">🎬 공단 영상 보기</button>' +
      '<button id="narrTtsBtn" onclick="EDU.toggleTts()" class="chip bg-white/10 text-amber-200 border border-white/20">' + (state.tts.on ? '⏸ 음성 정지' : '🔊 음성 듣기') + '</button></div></div>' +
      narrBody + '</div>';""")

s = s.replace("""<<<<<<< HEAD
    setChunkActive(i);
=======
    revealToChunk(i);
>>>>>>> 9515900 (feat(edu): 공단 영상 연결 + 스토리텔링 대본 전수 개고 + 사진·도해 정합 + 가독성/표 맞춤)""",
"""    setChunkActive(i);
    revealToChunk(i);""")

s = s.replace("""<<<<<<< HEAD
        setChunkActive(i);
=======
        revealToChunk(i);
>>>>>>> 9515900 (feat(edu): 공단 영상 연결 + 스토리텔링 대본 전수 개고 + 사진·도해 정합 + 가독성/표 맞춤)""",
"""        setChunkActive(i);
        revealToChunk(i);""")

io.open(p, 'w', encoding='utf-8').write(s)
print('merged')
