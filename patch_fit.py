import io

# ---------- narration josa fix
p = 'scripts/gen_narration_story.py'
s = io.open(p, encoding='utf-8').read()
old = '''        f"이 교시는 {who}를 위해 만들었습니다. 화면 15개, 50분이면 충분합니다.",'''
new = '''        f"이 교시는 {eul(who)} 위해 만들었습니다. 화면 15개, 50분이면 충분합니다.",'''
assert old in s
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8').write(s)

# ---------- edu.js: close video modal on navigation + fit slide to screen
p = 'js/edu.js'
s = io.open(p, encoding='utf-8').read()

s = s.replace("""  function openCourse(id) {
    var c = findCourse(id); if (!c) return;""",
"""  function openCourse(id) {
    closeVideos();
    var c = findCourse(id); if (!c) return;""")

s = s.replace("""  function openSeq(seq) {
    var c = state.course; if (!c) return;""",
"""  function openSeq(seq) {
    closeVideos();
    var c = state.course; if (!c) return;""")

s = s.replace("""  function goCatalog() {""", """  function goCatalog() {
    closeVideos();""")

# fit-to-screen: shrink slightly when a slide is taller than the viewport
s = s.replace("""  function setupReveal(sl) {""", """  function fitSlide() {
    var body = $('pBody'), inner = $('slideInner');
    if (!body || !inner) return;
    inner.style.zoom = '';
    var avail = body.clientHeight, need = inner.scrollHeight;
    if (avail > 120 && need > avail + 4) {
      var z = Math.max(0.78, Math.min(1, (avail - 6) / need));
      if (z < 0.995) inner.style.zoom = z.toFixed(3);
    }
  }
  function setupReveal(sl) {""")

s = s.replace("""    setupReveal(sl);
    syncNarrVisibility();""", """    setupReveal(sl);
    syncNarrVisibility();
    setTimeout(fitSlide, 40);""")

s = s.replace("""  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);""",
"""  window.addEventListener('resize', function () { try { fitSlide(); } catch (e) { } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);""")

io.open(p, 'w', encoding='utf-8').write(s)

# ---------- edu.html: subtitle bar readability
p = 'edu.html'
s = io.open(p, encoding='utf-8').read()
s = s.replace(".p-cap-txt { font-size:12.5px; line-height:1.55;",
              ".p-cap-txt { font-size:clamp(14px,1.15vw,16.5px); line-height:1.55;")
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
