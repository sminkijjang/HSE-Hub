import io

# ---- CSS: hide narration box while voice is playing
p = 'edu.html'
s = io.open(p, encoding='utf-8').read()
anchor = "  /* PPT식 순차 공개 */"
css = """  /* 음성 재생 중에는 본문 강사 해설 박스를 접고 하단 자막(pCaption)만 사용 */
  #viewPlayer .narr.tts-hide { display:none; }
  #viewPlayer .narr.tts-hide + * { margin-top:0; }
"""
s = s.replace(anchor, css + anchor, 1)
io.open(p, 'w', encoding='utf-8').write(s)

# ---- JS: toggle narration box visibility with playback state
p = 'js/edu.js'
s = io.open(p, encoding='utf-8').read()
s = s.replace("""  function updateTtsBtn() {
    var b = $('btnTts');""", """  function syncNarrVisibility() {
    var box = $('narrBox'); if (!box) return;
    box.classList.toggle('tts-hide', !!state.tts.on);
  }
  function updateTtsBtn() {
    syncNarrVisibility();
    var b = $('btnTts');""")
# also after slide render (box is re-created)
s = s.replace("""    $('slideInner').innerHTML = slideHtml(sl, m);
    setupReveal(sl);""", """    $('slideInner').innerHTML = slideHtml(sl, m);
    setupReveal(sl);
    syncNarrVisibility();""")
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
