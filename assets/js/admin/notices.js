/* ==========================================================================
   관리자 화면 : 관리자 공지사항 (2026-12-31 담당자 요청)
   월간 회의 내용 같은 것을 관리자끼리만 보는 게시판입니다. 방문자 화면과 회원 화면에는 어디에도 나오지 않습니다.
   - 글은 마스터만 올리고 고치고 지웁니다. 다른 관리자는 목록과 글을 보기만 합니다(보안 규칙이 지킵니다).
   - 댓글은 없습니다. 올린 글을 확인만 하는 게시판입니다.
   - 글은 staffNotices 에, 사진은 한 장씩 staffNoticePhotos 에 둡니다. 사진은 올릴 때 화면이 줄여서(긴 쪽 1600px, JPEG)
     글자(data:image/jpeg;base64,...)로 바꿔 DB 에 넣습니다. 파일 저장소를 쓰지 않아 무료 요금제 그대로입니다.
     문서 하나가 1MB 를 넘을 수 없어 사진 한 장은 약 0.9MB 아래로 줄입니다.
   - 주소: #notices 목록, #notices-글ID 글 보기.
   - 새 글이 올라오면 알림 메일은 tools/db-backup.gs 가 보냅니다(제목, 회의 날짜, 요약).
   ========================================================================== */
(function () {
  'use strict';
  var A = window.KYLA_ADMIN, el = A.el, add = A.add, text = A.text, num = A.num;
  var COL = 'staffNotices', PHOTOS = 'staffNoticePhotos';
  var MAX_PHOTOS = 10, MAX_SIDE = 1600, MAX_DATA = 900000, HEAD = 'data:image/jpeg;base64,';
  var SINCE_KEY = 'kyla.notices.since', READ_KEY = 'kyla.notices.read';
  var state = { q: '', trash: false, page: 1 };
  var photoCache = {};          // 이 화면에서 한 번 읽은 사진(사진 문서 ID → { data, w, h })

  function master() { return A.role === 'master'; }
  function dots(ymd) { return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.replace(/-/g, '.') : ''; }
  function all() {
    return A.store.all(COL).map(function (d) {
      return {
        id: d.id, doc: d, title: text(d.title), meetingOn: text(d.meetingOn), summary: text(d.summary), body: text(d.body),
        photoIds: Array.isArray(d.photoIds) ? d.photoIds.filter(function (x) { return typeof x === 'string' && /^[A-Za-z0-9]{20}$/.test(x); }) : [],
        created: A.time(d.createdAt), deleted: !!d.deletedAt
      };
    });
  }
  function live() { return all().filter(function (n) { return !n.deleted; }); }

  /* ---------- 새 글 표시 ----------
     이 브라우저에서 아직 열어 보지 않은 글에 '새 글'을 붙이고, 메뉴 옆에 그 수를 적습니다. 글을 열면 사라집니다.
     이 브라우저로 처음 들어온 때보다 먼저 올라온 글은 새 글로 치지 않습니다(처음 온 사람에게 지난 글이 모두 새 글로 보이지 않게).
     어느 글을 읽었는지는 이 브라우저에만 적어 둡니다. DB 에는 누가 읽었는지 남기지 않습니다. */
  var memo = { since: '', read: null };
  function since() {
    if (memo.since) return memo.since;
    var v = '';
    try { v = window.localStorage.getItem(SINCE_KEY) || ''; } catch (e) { v = ''; }
    if (!v) { v = new Date().toISOString(); try { window.localStorage.setItem(SINCE_KEY, v); } catch (e) { /* 저장소를 못 쓰면 이 화면에서만 기억합니다 */ } }
    return (memo.since = v);
  }
  function readIds() {
    if (memo.read) return memo.read;
    var list = [];
    try { list = JSON.parse(window.localStorage.getItem(READ_KEY) || '[]'); } catch (e) { list = []; }
    return (memo.read = Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string'; }) : []);
  }
  function markRead(id) {
    var list = readIds();
    if (list.indexOf(id) >= 0) return;
    list.push(id);
    if (list.length > 500) list.splice(0, list.length - 500);
    try { window.localStorage.setItem(READ_KEY, JSON.stringify(list)); } catch (e) { /* 이 화면에서만 기억합니다 */ }
  }
  function unread(n) { return !!n.created && n.created.iso > since() && readIds().indexOf(n.id) < 0; }
  function badge() { since(); return live().filter(unread).length; }

  /* ==========================================================================
     화면 1 : 목록
     ========================================================================== */
  var results = null;
  function renderList(root) {
    var s = state, trashCount = all().filter(function (n) { return n.deleted; }).length;
    if (!master()) s.trash = false;
    var head = el('div', 'adm-head'), tools = el('div', 'adm-tools');
    if (master() && !s.trash) add(tools, A.button('btn btn--sm', '새 글 올리기', function () { edit(null); }, 'tool:add'));
    add(tools, A.button('linkbtn', '새로 고침', function () { A.reload(); }, 'tool:reload'));
    add(head, add(el('div'), el('h1', 't-2', '관리자 공지사항' + (s.trash ? ': 휴지통' : '')),
      el('p', 'adm-head__sub', '월간 회의 내용처럼 관리자끼리만 보는 글입니다. 홈페이지와 회원 화면에는 나오지 않습니다.')), tools);
    add(root, head);

    var bar = el('div', 'adm-filters');
    add(bar, A.ui.search('제목, 내용', s.q, function (v) { s.q = v; s.page = 1; update(); }));
    add(root, bar);
    if (master()) {
      var line = el('div', 'adm-viewline');
      add(line, A.button('linkbtn adm-viewline__end', s.trash ? '글 목록으로 돌아가기' : '휴지통 (' + num(trashCount) + ')', function () { s.trash = !s.trash; s.page = 1; A.render(); }, 'tool:trash'));
      add(root, line);
    }
    results = el('div', 'adm-results');
    add(root, results);
    add(root, el('p', 'adm-foot', master()
      ? '글은 마스터만 올리고 고칩니다. 다른 관리자는 보기만 합니다. 새 글을 올리면 10분 안에 관리자 모두에게 알림 메일이 갑니다(알림을 켜 두었을 때).'
      : '글은 마스터가 올립니다. 이 화면에서는 보기만 할 수 있습니다.'));

    update();
  }
  function update() {
    if (!results) return;
    var s = state, q = s.q.toLowerCase();
    var list = all().filter(function (n) {
      if (n.deleted !== s.trash) return false;
      return !q || [n.title, n.summary, n.body].join('\n').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) {                              // 회의 날짜가 늦은 글부터, 같으면 늦게 올린 글부터
      var x = a.meetingOn || (a.created ? a.created.ymd : ''), y = b.meetingOn || (b.created ? b.created.ymd : '');
      if (x !== y) return x < y ? 1 : -1;
      var c = a.created ? a.created.iso : '', d = b.created ? b.created.iso : '';
      return c === d ? 0 : (c < d ? 1 : -1);
    });
    var total = list.length;
    list.forEach(function (n, i) { n.no = total - i; });   // 번호: 오래된 글이 1번
    results.textContent = '';
    var columns = [
      { key: 'no', label: '번호', cls: 'adm-col-nowrap', num: true, text: function (n) { return String(n.no); } },
      { key: 'title', label: '제목', cls: 'adm-col-main', head: true, text: function (n) { return n.title; },
        node: function (n) {
          var box = el('span', 'adm-strong', n.title || '(제목 없음)');
          return [box, n.photoIds.length ? el('small', 'adm-mark', '사진 ' + n.photoIds.length) : null, unread(n) ? el('small', 'adm-mark adm-mark--new', '새 글') : null];
        } },
      { key: 'meeting', label: '회의 날짜', cls: 'adm-col-date', text: function (n) { return dots(n.meetingOn); } },
      { key: 'created', label: '올린 날', cls: 'adm-col-date adm-col-roomy', text: function (n) { return n.created ? n.created.date : ''; } }
    ];
    add(results, A.ui.table({
      caption: '관리자 공지사항 목록', columns: columns, rows: list, page: s.page, size: 20,
      rowKey: function (n) { return n.id; },
      onPage: function (p) { s.page = p; A.keepFocus(update); results.scrollIntoView({ block: 'start' }); },
      onOpen: s.trash ? null : function (n) { A.go('notices-' + n.id); },
      // 글은 제목을 눌러 엽니다. 휴지통에서만 줄마다 단추가 있습니다.
      actions: s.trash ? function (n) {
        return [A.button('adm-rowbtn', '되돌리기', function () { restore(n); }), A.button('adm-rowbtn adm-rowbtn--danger', '완전히 삭제', function () { purge(n); })];
      } : null,
      empty: s.trash ? { title: '휴지통이 비어 있습니다', text: '' }
        : (q ? { title: '찾는 글이 없습니다', text: '찾는 말을 줄이거나 지워 보세요.' }
          : { title: '아직 올린 글이 없습니다', text: master() ? '"새 글 올리기"로 회의 내용을 올릴 수 있습니다.' : '' })
    }));
  }

  /* ==========================================================================
     화면 2 : 글 보기
     ========================================================================== */
  function loadPhoto(id) {
    if (photoCache[id]) return Promise.resolve(photoCache[id]);
    return A.api.get(PHOTOS, id).then(function (d) {
      var data = d ? text(d.data) : '';
      if (data.slice(0, HEAD.length) !== HEAD || !/^[A-Za-z0-9+/=]+$/.test(data.slice(HEAD.length))) return null;   // 사진 글자가 아닌 것은 화면에 넣지 않습니다
      return (photoCache[id] = { data: data, w: A.count(d.w) || 0, h: A.count(d.h) || 0 });
    });
  }
  // 본문과 요약: 글자 그대로 넣되, https:// 주소만 누를 수 있는 링크로 만듭니다(원본 파일을 구글 드라이브에 두고 주소를 적을 수 있게).
  // 주소는 영문·숫자·기호까지만 잇고(바로 붙은 한글은 주소가 아닙니다), 끝의 문장 부호는 뺍니다. 그 밖의 글자는 모두 textNode 입니다.
  function rich(cls, value) {
    var box = el('div', cls), s = String(value || ''), re = /https:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&()*+,;=%]+/g, last = 0, m;
    while ((m = re.exec(s))) {
      var url = m[0].replace(/[.,;:!?)\]]+$/, ''), okUrl = null;
      try { okUrl = new URL(url); } catch (e) { okUrl = null; }
      if (!okUrl || okUrl.protocol !== 'https:' || !okUrl.hostname) continue;
      if (m.index > last) box.appendChild(document.createTextNode(s.slice(last, m.index)));
      var a = el('a', 'adm-post__link', url);
      a.href = okUrl.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      box.appendChild(a);
      last = m.index + url.length;
    }
    if (last < s.length) box.appendChild(document.createTextNode(s.slice(last)));
    return box;
  }
  // 사진 문서 지우기. 한 번에 조금씩 나눠 보냅니다(보안 규칙이 한 번의 쓰기 묶음에서 확인할 수 있는 양에 한도가 있습니다).
  function dropPhotos(ids) {
    ids = ids.slice();
    var step = function () {
      if (!ids.length) return Promise.resolve();
      var part = ids.splice(0, 4);
      return A.api.commit(part.map(function (x) { return A.write.del(PHOTOS, x); })).then(function () {
        part.forEach(function (x) { delete photoCache[x]; });
        return step();
      });
    };
    return step();
  }
  function renderView(root, n) {
    markRead(n.id);
    A.refreshNav();
    add(root, add(el('p', 'adm-back'), A.button('linkbtn', '‹ 공지사항 목록', function () { A.go('notices'); }, 'tool:back')));
    var head = el('div', 'adm-head'), tools = null;
    if (master()) { tools = el('div', 'adm-tools'); add(tools, A.button('btn btn--sm btn--ghost', '수정', function () { edit(n); }, 'tool:edit')); }
    add(head, add(el('div'), el('h1', 't-2', n.title || '(제목 없음)'),
      el('p', 'adm-head__sub', [n.meetingOn ? '회의 날짜 ' + dots(n.meetingOn) : '', n.created ? '올린 날 ' + n.created.date : ''].filter(Boolean).join(' · '))), tools);
    add(root, head);

    var post = el('article', 'adm-post');
    if (n.summary) add(post, add(el('div', 'adm-post__sum'), el('p', 'adm-post__label', '요약'), rich('adm-post__text', n.summary)));
    add(post, rich('adm-post__text', n.body || '(내용 없음)'));
    if (n.photoIds.length) {
      var box = el('div', 'adm-post__photos');
      n.photoIds.forEach(function (id, i) {
        var fig = el('figure', 'adm-post__photo'), wait = el('p', 'adm-loading', '사진 ' + (i + 1) + '을(를) 불러오고 있습니다.');
        add(fig, wait); add(box, fig);
        loadPhoto(id).then(function (p) {
          fig.textContent = '';
          if (!p) { add(fig, el('p', 'adm-loading is-error', '사진 ' + (i + 1) + '을(를) 찾지 못했습니다.')); return; }
          var img = el('img');
          img.alt = n.title + ' 사진 ' + (i + 1); img.src = p.data;
          if (p.w && p.h) { img.width = p.w; img.height = p.h; }
          add(fig, img);
        }, function (err) {
          fig.textContent = '';
          add(fig, el('p', 'adm-loading is-error', '사진 ' + (i + 1) + '을(를) 불러오지 못했습니다. ' + A.errorText(err)));
        });
      });
      add(post, box);
    }
    add(root, post);
    add(root, add(el('p', 'adm-back adm-back--end'), A.button('linkbtn', '‹ 공지사항 목록', function () { A.go('notices'); })));
  }

  /* ==========================================================================
     사진 줄이기: 긴 쪽 1600px 의 JPEG 로 바꾸고, 0.9MB 를 넘으면 화질과 크기를 조금씩 낮춥니다.
     관리자 화면은 보안 정책 때문에 blob: 주소의 그림을 못 열어, 파일을 글자(data:)로 읽어서 엽니다.
     ========================================================================== */
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var bad = function () { reject(new Error('"' + file.name + '" 사진을 열지 못했습니다. JPG 나 PNG 파일로 다시 골라 주세요.')); };
      if (!/^image\//.test(file.type || '')) { bad(); return; }
      var reader = new FileReader();
      reader.onerror = bad;
      reader.onload = function () {
        var img = new Image();
        img.onerror = bad;
        img.onload = function () {
          var side = MAX_SIDE, quality = 0.82, out = null, w = 0, h = 0;
          for (var i = 0; i < 8; i++) {
            var k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
            w = Math.max(1, Math.round(img.naturalWidth * k)); h = Math.max(1, Math.round(img.naturalHeight * k));
            var c = document.createElement('canvas'), ctx = c.getContext('2d');
            c.width = w; c.height = h;
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);      // 투명한 PNG 는 흰 바탕으로
            ctx.drawImage(img, 0, 0, w, h);
            out = c.toDataURL('image/jpeg', quality);
            if (out.slice(0, HEAD.length) === HEAD && out.length <= MAX_DATA) { resolve({ data: out, w: w, h: h }); return; }
            if (quality > 0.6) quality -= 0.1; else side = Math.round(side * 0.8);
          }
          reject(new Error('"' + file.name + '" 사진을 충분히 줄이지 못했습니다. 더 작은 사진으로 골라 주세요.'));
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  /* ---------- 한 번에 붙여 넣기 ----------
     아래 꼴의 글을 붙여 넣으면 제목, 회의 날짜, 요약, 본문 칸을 채웁니다. '본문:' 다음은 끝까지 본문입니다.
       제목: 2027년 1월 월간 회의
       회의 날짜: 2027-01-15
       요약: 두세 줄
       본문:
       ...                                                                    */
  function parsePaste(raw) {
    var lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n'), out = {}, key = '', buf = [];
    var NAMES = { '제목': 'title', '회의 날짜': 'meetingOn', '회의날짜': 'meetingOn', '날짜': 'meetingOn', '요약': 'summary', '본문': 'body', '내용': 'body' };
    var flush = function () { if (key) out[key] = buf.join('\n').replace(/^\n+|\s+$/g, ''); buf = []; };
    lines.forEach(function (line) {
      // 줄 앞의 기호(-, *, #)나 굵게 표시(**)가 붙어 있어도 읽습니다
      var m = key === 'body' ? null : /^\s*(?:[-*#>]+\s*)?\**\s*(제목|회의 ?날짜|날짜|요약|본문|내용)\s*\**\s*[:：]\s*\**\s*(.*)$/.exec(line);
      if (m) { flush(); key = NAMES[m[1].replace(/\s+/g, ' ')] || NAMES[m[1]]; buf = m[2] ? [m[2]] : []; }
      else if (key) buf.push(line);
    });
    flush();
    if (out.meetingOn) {
      var d = /(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})/.exec(out.meetingOn);
      out.meetingOn = d ? d[1] + '-' + ('0' + d[2]).slice(-2) + '-' + ('0' + d[3]).slice(-2) : '';
    }
    return out;
  }

  /* ==========================================================================
     올리기·수정 창 (마스터만)
     ========================================================================== */
  function edit(n) {
    if (!master()) return;
    var isNew = !n, d = n ? n.doc : {};
    var kept = n ? n.photoIds.slice() : [], added = [];      // kept: 남겨 둘 기존 사진 ID, added: 새로 고른 사진({ data, w, h, name })
    var photoNode = el('div', 'adm-pics'), photoMsg = el('p', 'field__err'), picker = el('input', 'adm-pics__file');
    photoMsg.hidden = true;
    picker.type = 'file'; picker.accept = 'image/*'; picker.multiple = true;
    var changed = false;
    function drawPhotos() {
      photoNode.textContent = '';
      var list = el('ul', 'adm-pics__list');
      var item = function (label, fill, onDrop) {
        var li = el('li', 'adm-pics__item'), thumb = el('div', 'adm-pics__thumb'), x = A.button('adm-rowbtn', '빼기', onDrop);
        x.setAttribute('aria-label', label + ' 빼기');
        fill(thumb);
        add(li, thumb, el('span', 'adm-pics__name', label), x);
        add(list, li);
      };
      kept.forEach(function (id, i) {
        item('올려 둔 사진 ' + (i + 1), function (thumb) {
          loadPhoto(id).then(function (p) { if (p) { var im = el('img'); im.alt = ''; im.src = p.data; add(thumb, im); } }, function () { /* 미리보기만 비워 둡니다 */ });
        }, function () { kept.splice(kept.indexOf(id), 1); changed = true; drawPhotos(); });
      });
      added.forEach(function (p) {
        item(p.name, function (thumb) { var im = el('img'); im.alt = ''; im.src = p.data; add(thumb, im); },
          function () { added.splice(added.indexOf(p), 1); changed = true; drawPhotos(); });
      });
      if (kept.length + added.length) add(photoNode, list);
      add(photoNode, el('p', 'field__hint', '사진 ' + (kept.length + added.length) + '장 / 최대 ' + MAX_PHOTOS + '장. 올릴 때 화면이 알맞은 크기로 줄입니다. 본문 아래에 고른 순서대로 보입니다.'));
    }
    picker.addEventListener('change', function () {
      var files = Array.prototype.slice.call(picker.files || []), room = MAX_PHOTOS - kept.length - added.length;
      photoMsg.hidden = true; photoMsg.textContent = '';
      var over = files.length > room;
      files = files.slice(0, Math.max(0, room));
      var step = function (i) {
        if (i >= files.length) {
          picker.value = '';
          if (over) { photoMsg.textContent = '사진은 ' + MAX_PHOTOS + '장까지 올릴 수 있어, 넘는 사진은 넣지 않았습니다.'; photoMsg.hidden = false; }
          drawPhotos(); return;
        }
        shrink(files[i]).then(function (p) { p.name = files[i].name; added.push(p); changed = true; step(i + 1); },
          function (err) { photoMsg.textContent = err.message; photoMsg.hidden = false; step(i + 1); });
      };
      step(0);
    });

    var pasteBox = null;
    var fields = [
      { key: 'paste', type: 'custom', wide: true, build: function (values, id) {
        var wrap = el('details', 'adm-paste'), sum = el('summary', '', '한 번에 붙여 넣기'), ta = el('textarea', 'input'), go = A.button('btn btn--sm btn--ink', '칸에 채우기', function () {
          var got = parsePaste(ta.value), inputs = form.node.querySelectorAll('[data-nk]'), n = 0;
          Array.prototype.forEach.call(inputs, function (i) { var k = i.getAttribute('data-nk'); if (got[k] !== undefined && got[k] !== '') { i.value = got[k]; n++; } });
          note.textContent = n ? '칸 ' + n + '개를 채웠습니다. 아래에서 확인한 뒤 저장해 주세요.' : '"제목:", "회의 날짜:", "요약:", "본문:" 으로 시작하는 줄을 찾지 못했습니다.';
          note.hidden = false;
        }), note = el('p', 'field__hint');
        ta.id = id; ta.rows = 5; ta.setAttribute('aria-label', '정리된 글 붙여 넣기');
        ta.placeholder = '제목: 2027년 1월 월간 회의\n회의 날짜: 2027-01-15\n요약: 두세 줄\n본문:\n(여기부터 끝까지 본문)';
        note.hidden = true; pasteBox = ta;
        add(wrap, sum, el('p', 'field__hint', '정리해 받은 글을 통째로 붙여 넣고 "칸에 채우기"를 누르면 아래 칸이 채워집니다.'), ta, add(el('p', 'adm-paste__go'), go), note);
        return { node: wrap };
      } },
      { key: 'title', label: '제목', required: true, max: 120, wide: true },
      { key: 'meetingOn', label: '회의 날짜', type: 'date', hint: '목록에 이 날짜가 보이고, 이 날짜가 늦은 글이 위에 옵니다.' },
      { key: 'summary', label: '요약', type: 'textarea', max: 500, rows: 3, wide: true, hint: '두세 줄. 글 맨 위에 보이고, 알림 메일에도 이 내용이 갑니다. 메일에 적기 곤란한 내용은 넣지 않습니다.' },
      { key: 'body', label: '본문', type: 'textarea', required: true, max: 20000, rows: 14, wide: true, hint: '줄을 바꾼 대로 보입니다. https:// 로 시작하는 주소는 누를 수 있는 링크가 됩니다(원본 파일은 구글 드라이브에 두고 공유 주소를 적으면 됩니다).' },
      { key: 'photos', type: 'custom', wide: true, build: function (values, id) {
        var wrap = el('div'), lab = el('label', 'field__label', '사진'), pick = el('p', 'adm-pics__pick');
        lab.htmlFor = id; picker.id = id;
        add(pick, picker);
        add(wrap, lab, pick, photoNode, photoMsg);
        return { node: wrap };
      } }
    ];
    var values = isNew ? {} : { title: n.title, meetingOn: n.meetingOn, summary: n.summary, body: n.body };
    var form = A.ui.form(fields, values), body = el('div');
    // 붙여 넣은 글을 채워 넣을 칸에 이름표를 붙입니다(양식이 만든 순서: 제목, 회의 날짜, 요약, 본문).
    var named = Array.prototype.filter.call(form.node.querySelectorAll('input.input, textarea.input'), function (i) { return i !== pasteBox; });
    ['title', 'meetingOn', 'summary', 'body'].forEach(function (k, i) { if (named[i]) named[i].setAttribute('data-nk', k); });
    drawPhotos();
    add(body, form.node);
    if (!isNew) {
      var meta = el('dl', 'adm-meta');
      var row = function (k, v) { if (v) add(meta, add(el('div'), el('dt', '', k), el('dd', '', v))); };
      row('올린 날', n.created ? n.created.date + ' ' + n.created.clock : '');
      row('마지막 수정', A.stampText(d.updatedAt, text(d.updatedBy)));
      add(body, meta);
    }

    var save = function () {
      var got = form.read();
      if (!got.ok) { A.ui.dialogError('표시된 칸을 고친 뒤 다시 저장해 주세요.'); return; }
      var g = got.data, id = isNew ? A.newId() : n.id, fresh = added.map(function (p) { return { id: A.newId(), p: p }; });
      var dropped = isNew ? [] : n.photoIds.filter(function (x) { return kept.indexOf(x) < 0; });
      A.ui.dialogError(''); A.ui.busy(true);
      // 1) 새 사진을 한 장씩 올립니다(문서 하나가 1MB 까지라 한 번에 묶어 보내지 않습니다)  2) 글을 저장합니다  3) 뺀 사진을 지웁니다
      var up = function (i) {
        if (i >= fresh.length) return Promise.resolve();
        A.ui.dialogError('사진을 올리고 있습니다 (' + (i + 1) + '/' + fresh.length + '). 창을 닫지 말아 주세요.');
        var f = fresh[i], pd = A.stamp({ noticeId: id, data: f.p.data, w: f.p.w, h: f.p.h });
        return A.api.commit([A.write.set(PHOTOS, f.id, pd, { create: true, times: ['updatedAt'] })]).then(function () {
          photoCache[f.id] = { data: f.p.data, w: f.p.w, h: f.p.h };
          return up(i + 1);
        });
      };
      var data = A.stamp({ title: g.title, meetingOn: g.meetingOn, summary: g.summary, body: g.body, photoIds: kept.concat(fresh.map(function (f) { return f.id; })) });
      var times = isNew ? ['createdAt', 'updatedAt'] : ['updatedAt'], result = null;
      up(0).then(function () {
        A.ui.dialogError('');
        var w = isNew ? A.write.set(COL, id, data, { create: true, times: times }) : A.write.set(COL, id, data, { mask: Object.keys(data), times: times, base: d._updateTime });
        return A.api.commit([w]);
      }).then(function (res) {
        result = res;
        var doc = isNew ? { id: id } : d;
        Object.keys(data).forEach(function (k) { doc[k] = data[k]; });
        A.store.put(COL, id, A.committed(doc, res, times));
        return dropPhotos(dropped).then(null, function () { /* 못 지운 사진 문서는 글에서 이미 빠져 있습니다 */ });
      }).then(function () {
        A.ui.busy(false); A.ui.close(true);
        if (isNew) markRead(id);                 // 내가 올린 글은 새 글로 세지 않습니다
        A.ui.toast(isNew ? '글을 올렸습니다.' : '고친 내용을 저장했습니다.');
        if (isNew) A.go('notices-' + id); else A.render();
      }, function (err) {
        A.ui.busy(false);
        // 글이 저장되지 않았으면 방금 올린 사진을 다시 지웁니다(다음에 다시 저장하면 새로 올라갑니다).
        if (!result && fresh.length) dropPhotos(fresh.map(function (f) { return f.id; })).then(null, function () { /* 못 지워도 글에는 붙지 않습니다 */ });
        A.ui.dialogError('저장하지 못했습니다. ' + A.errorText(err));
      });
    };
    A.ui.open({
      title: isNew ? '관리자 공지사항 올리기' : '관리자 공지사항 수정', body: body,
      dirty: function () { return changed || form.dirty(); },
      focus: function () { var i = form.node.querySelector('[data-nk="title"]'); if (i) i.focus(); },
      actions: [
        isNew ? null : { label: '휴지통으로 옮기기', cls: 'linkbtn linkbtn--danger', left: true, onClick: function () { trash(n); } },
        { label: '취소', cls: 'linkbtn', onClick: function () { A.ui.close(); } },
        { label: '저장', cls: 'btn btn--sm', onClick: save }
      ].filter(Boolean)
    });
  }

  /* ---------- 휴지통 (마스터만) ---------- */
  function trash(n) {
    A.ui.busy(true);
    A.trash.move(COL, n.doc).then(function () {
      A.ui.busy(false); A.ui.close(true);
      A.ui.toast('휴지통으로 옮겼습니다. 다른 관리자의 목록에서 빠집니다.');
      A.go('notices');
    }, function (err) { A.ui.busy(false); A.ui.dialogError('옮기지 못했습니다. ' + A.errorText(err)); });
  }
  function restore(n) {
    A.trash.restore(COL, n.doc).then(function () { A.ui.toast('되돌렸습니다.'); A.render(); },
      function (err) { A.ui.toast('되돌리지 못했습니다. ' + A.errorText(err), true); });
  }
  function purge(n) {
    A.ui.ask({ title: '완전히 삭제할까요?', text: '"' + n.title + '" 글과 사진 ' + n.photoIds.length + '장을 DB에서 지웁니다. 되돌릴 수 없습니다.', yes: '완전히 삭제', danger: true }).then(function (yes) {
      if (!yes) return;
      // 사진을 먼저 지우고 글을 지웁니다. 중간에 멈추면 글이 휴지통에 남아 있어 다시 눌러 마저 지울 수 있습니다.
      dropPhotos(n.photoIds).then(function () { return A.api.commit([A.write.del(COL, n.id, n.doc._updateTime)]); }).then(function () {
        A.store.put(COL, n.id, null);
        A.ui.toast('완전히 삭제했습니다.'); A.render();
      }, function (err) { A.ui.toast('삭제하지 못했습니다. ' + A.errorText(err), true); });
    });
  }

  /* ---------- 어느 화면을 그릴지 ---------- */
  function render(root) {
    var sub = A.sub || '';
    results = null;
    if (sub) {
      var n = live().filter(function (x) { return x.id === sub; })[0];
      if (n) { renderView(root, n); return; }
      A.sub = '';
      try { window.history.replaceState(null, '', '#notices'); } catch (e) { /* 주소를 못 바꿔도 화면은 목록입니다 */ }
    }
    renderList(root);
  }

  A.section({ id: 'notices', title: '관리자 공지사항', needs: [COL], badge: badge, render: render });
})();
