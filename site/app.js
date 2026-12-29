/* ==========================================================================
   Anvel Standalone Product Website — Interactive Controller (Zero Dependencies)
   Drives:
   1. Theme toggle & localStorage persistence (darkroom obsidian <-> gallery white)
   2. Scroll-triggered independent header download capsule & single-direction reveal
   3. Interactive Lab ①: Linear Chat vs Node DAG with dynamic SVG Bezier wires
   4. Interactive Lab ②: Fullscreen Red Annotation + Center-Axis Split Compare
   5. Interactive Lab ③: 8 Official Skills Live Node Controls & Output Preview
   6. Accessible Screenshot Zoom Modal with Escape + focus restoration (zero empty img)
   ========================================================================== */

(function () {
  'use strict';

  const THEME_KEY = 'anvel-site-theme';
  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------------------
     1. Theme Persistence & Switching
     ------------------------------------------------------------------------ */
  const htmlEl = document.documentElement;
  const themeBtn = document.getElementById('themeToggle');
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');

  function applyTheme(theme, persist) {
    htmlEl.setAttribute('data-theme', theme);
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', theme === 'light' ? '#FAFAFA' : '#0A0A0A');
    }
    if (themeBtn) {
      themeBtn.setAttribute(
        'aria-label',
        theme === 'dark' ? '切换浅色展廊主题' : '切换深色曜石主题'
      );
    }
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch (_) {}
    }
    refreshHeroLoadedState();
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = htmlEl.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next, true);
    });
  }

  /* ------------------------------------------------------------------------
     2. Graceful Image Loaded State Detection
     ------------------------------------------------------------------------ */
  function bindImageLoad(img) {
    const frame = img.closest('.shot-frame, .compare-viewport');
    const markLoaded = () => {
      if (img.naturalWidth > 0) {
        img.classList.add('is-loaded');
        if (frame) frame.classList.add('has-loaded');
      }
    };
    if (img.complete && img.naturalWidth > 0) {
      markLoaded();
    } else {
      img.addEventListener('load', markLoaded, { once: true });
    }
  }

  function refreshHeroLoadedState() {
    const heroFrame = document.querySelector('.shot-hero');
    if (!heroFrame) return;
    const isLight = htmlEl.getAttribute('data-theme') === 'light';
    const activeImg = heroFrame.querySelector(isLight ? '.shot-theme-light' : '.shot-theme-dark');
    if (activeImg && activeImg.complete && activeImg.naturalWidth > 0) {
      activeImg.classList.add('is-loaded');
      heroFrame.classList.add('has-loaded');
    } else {
      heroFrame.classList.remove('has-loaded');
    }
  }

  document.querySelectorAll('.shot-img, .compare-img').forEach(bindImageLoad);
  refreshHeroLoadedState();

  /* ------------------------------------------------------------------------
     3. Header Scroll State & Scroll-Revealed Sibling Download Capsule
     ------------------------------------------------------------------------ */
  const heroSentinel = document.getElementById('heroCtaSentinel');
  const headerDlSlot = document.getElementById('headerDownloadSlot');
  const headerDlBtn = document.getElementById('headerDownloadBtn');

  function setHeaderDownloadVisible(visible) {
    document.body.classList.toggle('show-header-dl', visible);
    if (headerDlSlot) headerDlSlot.setAttribute('aria-hidden', visible ? 'false' : 'true');
    if (headerDlBtn) headerDlBtn.setAttribute('tabindex', visible ? '0' : '-1');
  }

  window.addEventListener(
    'scroll',
    () => {
      document.body.classList.toggle('is-scrolled', window.scrollY > 12);
    },
    { passive: true }
  );
  document.body.classList.toggle('is-scrolled', window.scrollY > 12);

  if (heroSentinel && 'IntersectionObserver' in window) {
    const heroObs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setHeaderDownloadVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { threshold: 0, rootMargin: '-56px 0px 0px 0px' }
    );
    heroObs.observe(heroSentinel);
  }

  /* ------------------------------------------------------------------------
     4. Single-Direction Scroll Reveal (Never Replays on Scroll Up)
     ------------------------------------------------------------------------ */
  const revealNodes = document.querySelectorAll('[data-reveal]');
  if (revealNodes.length && 'IntersectionObserver' in window && !prefersReducedMotion()) {
    const revObs = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed');
            obs.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -36px 0px' }
    );
    revealNodes.forEach((el) => revObs.observe(el));
  } else {
    revealNodes.forEach((el) => el.classList.add('is-revealed'));
  }

  /* ------------------------------------------------------------------------
     5. Reusable 40px Capsule Sliding Pill Positioning
     ------------------------------------------------------------------------ */
  const sliderGroups = new Map();

  function updateCapsuleSlider(groupEl) {
    const slider = groupEl.querySelector('.capsule-slider');
    const activeTab = groupEl.querySelector('[aria-selected="true"]');
    if (!slider || !activeTab) return;
    const offset = activeTab.offsetLeft - 4;
    slider.style.width = `${activeTab.offsetWidth}px`;
    slider.style.transform = `translateX(${Math.max(0, offset)}px)`;
  }

  document.querySelectorAll('[data-slider-group]').forEach((groupEl) => {
    sliderGroups.set(groupEl.dataset.sliderGroup, groupEl);
    updateCapsuleSlider(groupEl);
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => updateCapsuleSlider(groupEl));
      ro.observe(groupEl);
    }
  });

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      sliderGroups.forEach((groupEl) => updateCapsuleSlider(groupEl));
    });
  }

  /* ------------------------------------------------------------------------
     6. Interactive Lab ①: Linear Chat vs Node DAG (Dynamic Bezier Wires)
     ------------------------------------------------------------------------ */
  const dagCanvas = document.getElementById('dagCanvas');
  const dagEdgesSvg = document.getElementById('dagEdgesSvg');
  const dagTelemetry = document.getElementById('dagTelemetry');
  const dagPayloadDesc = document.getElementById('dagPayloadDesc');
  const panelDag = document.getElementById('panelDag');
  const panelLinear = document.getElementById('panelLinear');

  const DAG_CONNECTIONS = [
    { id: 'e1', from: 'src-portrait', to: 'mid-concat', branches: ['mix'] },
    { id: 'e2', from: 'src-coat', to: 'mid-concat', branches: ['mix'] },
    { id: 'e3', from: 'mid-concat', to: 'out-mix', branches: ['mix'] },
    { id: 'e4', from: 'src-duo', to: 'mid-slot', branches: ['replace'] },
    { id: 'e5', from: 'src-portrait', to: 'mid-slot', branches: ['replace'] },
    { id: 'e6', from: 'mid-slot', to: 'out-replace', branches: ['replace'] },
    { id: 'e7', from: 'src-portrait', to: 'out-analysis', branches: ['analysis'] },
    { id: 'e8', from: 'src-analysis', to: 'out-analysis', branches: ['analysis'] },
  ];

  const DAG_BRANCH_META = {
    mix: {
      nodes: ['src-portrait', 'src-coat', 'mid-concat', 'out-mix'],
      telemetry:
        '实际输入：<strong class="num">2 张直连图 + 1 条指令</strong> · 隔离无关节点 <strong class="num">4 个</strong>',
      desc: '仅打包 <code>@图1 黑西装人物</code>、<code>@图2 银灰机能风衣</code> 与融合指令，双人合影与 6 维反推完全隔离。支持 <span class="nw">⌘/Ctrl+L</span> <span class="nw">多图聚合</span>、最高 <span class="nw">24 节点</span>交叉矩阵与同层并发调度。',
    },
    replace: {
      nodes: ['src-duo', 'src-portrait', 'mid-slot', 'out-replace'],
      telemetry:
        '实际输入：<strong class="num">合影底图 + 替换槽 + 黑白蒙版</strong> · 人物 #1 <strong class="num">0 像素</strong>变动',
      desc: '强制将原合影底图排在人物 #2 替换槽之前，自动生成隐藏黑白定位蒙版；生成后按人物边界与未选人脸硬屏蔽回贴原像素。',
    },
    analysis: {
      nodes: ['src-portrait', 'src-analysis', 'out-analysis'],
      telemetry:
        '实际输入：<strong class="num">1 张主体图 + 2 维光影/色彩</strong> · 隔离原图主体与无关槽位',
      desc: '6 维画面反推将参考图拆解为姿态、画风、线稿、构图、光影与色彩纯属性（绝不泄露原图主体），每行可独立连出且面板折叠后依然保活。',
    },
  };

  let currentDagMode = 'dag';
  let currentDagBranch = 'mix';

  function renderDagEdges() {
    if (!dagCanvas || !dagEdgesSvg || panelDag.hidden) return;
    const canvasRect = dagCanvas.getBoundingClientRect();
    if (canvasRect.width === 0) return;

    dagEdgesSvg.setAttribute('viewBox', `0 0 ${canvasRect.width} ${canvasRect.height}`);
    dagEdgesSvg.innerHTML = '';

    DAG_CONNECTIONS.forEach((conn) => {
      const outEl = dagCanvas.querySelector(`[data-port-out="${conn.from}"]`);
      const inEl = dagCanvas.querySelector(`[data-port-in="${conn.to}"]`);
      if (!outEl || !inEl) return;

      const r1 = outEl.getBoundingClientRect();
      const r2 = inEl.getBoundingClientRect();
      const x1 = r1.left + r1.width / 2 - canvasRect.left;
      const y1 = r1.top + r1.height / 2 - canvasRect.top;
      const x2 = r2.left + r2.width / 2 - canvasRect.left;
      const y2 = r2.top + r2.height / 2 - canvasRect.top;
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.48);

      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(
        x2 - dx
      ).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

      const isActive = conn.branches.includes(currentDagBranch);

      const basePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      basePath.setAttribute('d', d);
      basePath.setAttribute('class', `dag-edge-path ${isActive ? 'is-active' : 'is-dimmed'}`);
      dagEdgesSvg.appendChild(basePath);

      if (isActive) {
        const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        flowPath.setAttribute('d', d);
        flowPath.setAttribute('class', 'dag-edge-flow is-active');
        dagEdgesSvg.appendChild(flowPath);
      }
    });
  }

  function applyDagBranch(branchKey) {
    currentDagBranch = branchKey;
    const meta = DAG_BRANCH_META[branchKey];
    if (!meta || !dagCanvas) return;

    dagCanvas.querySelectorAll('.dag-node').forEach((nodeEl) => {
      const id = nodeEl.dataset.node;
      const inPath = meta.nodes.includes(id);
      const isTarget = nodeEl.dataset.branchTarget === branchKey;
      nodeEl.classList.toggle('is-dimmed', !inPath);
      nodeEl.classList.toggle('is-upstream', inPath && !isTarget);
      if (nodeEl.classList.contains('dag-branch-node')) {
        nodeEl.classList.toggle('is-selected', isTarget);
        nodeEl.setAttribute('aria-pressed', isTarget ? 'true' : 'false');
      }
    });

    document.querySelectorAll('.branch-pill').forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.branch === branchKey);
    });

    if (currentDagMode === 'dag') {
      if (dagTelemetry) dagTelemetry.innerHTML = meta.telemetry;
      if (dagPayloadDesc) dagPayloadDesc.innerHTML = meta.desc;
    }

    renderDagEdges();
  }

  function applyDagMode(mode) {
    currentDagMode = mode;
    const groupEl = sliderGroups.get('dagMode');
    if (groupEl) {
      groupEl.querySelectorAll('.capsule-tab').forEach((tab) => {
        tab.setAttribute('aria-selected', tab.dataset.mode === mode ? 'true' : 'false');
      });
      updateCapsuleSlider(groupEl);
    }

    const isLinear = mode === 'linear';
    if (panelDag) {
      panelDag.hidden = isLinear;
      panelDag.classList.toggle('is-hidden', isLinear);
    }
    if (panelLinear) {
      panelLinear.hidden = !isLinear;
      panelLinear.classList.toggle('is-hidden', !isLinear);
    }

    if (isLinear) {
      if (dagTelemetry) {
        dagTelemetry.innerHTML =
          '累计塞入上下文：<strong class="num">4 轮对话 · 4 张旧图 · 382 字</strong> · 跑偏风险 <strong>高</strong>';
      }
      if (dagPayloadDesc) {
        dagPayloadDesc.innerHTML =
          '线性聊天没有隔离边界：每一轮都会把过期指令与旧版废图全量重传，导致人物串脸、响应拖慢，只能反复重开新窗口手工上传参考图。';
      }
    } else {
      applyDagBranch(currentDagBranch);
      requestAnimationFrame(renderDagEdges);
    }
  }

  document.querySelectorAll('[data-slider-group="dagMode"] .capsule-tab').forEach((tab) => {
    tab.addEventListener('click', () => applyDagMode(tab.dataset.mode));
  });

  document.querySelectorAll('.branch-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      if (currentDagMode !== 'dag') applyDagMode('dag');
      applyDagBranch(pill.dataset.branch);
    });
  });

  document.querySelectorAll('.dag-branch-node').forEach((nodeBtn) => {
    nodeBtn.addEventListener('click', () => applyDagBranch(nodeBtn.dataset.branchTarget));
  });

  if (dagCanvas && 'ResizeObserver' in window) {
    new ResizeObserver(() => renderDagEdges()).observe(dagCanvas);
  }
  applyDagBranch('mix');

  /* ------------------------------------------------------------------------
     7. Interactive Lab ②: Red Annotation + Center-Axis Split Compare
     Default split 58% keeps center drag handle clearly clear of red waist loop
     ------------------------------------------------------------------------ */
  const compareViewport = document.getElementById('compareViewport');
  const compareHandle = document.getElementById('compareHandle');
  const compareReadout = document.getElementById('compareReadout');
  const toggleAnnoBtn = document.getElementById('toggleAnnoBtn');
  const compareAnnoSvg = document.getElementById('compareAnnotationSvg');
  const compareAnnoTag = document.getElementById('compareAnnoTag');

  let splitPct = 58;
  let isDraggingSplit = false;

  function setSplit(pct, animate) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    splitPct = clamped;
    if (!compareViewport) return;

    if (animate && !prefersReducedMotion()) {
      compareViewport.classList.add('is-animating');
    } else {
      compareViewport.classList.remove('is-animating');
    }

    compareViewport.style.setProperty('--split', `${clamped}%`);
    if (compareHandle) compareHandle.setAttribute('aria-valuenow', String(clamped));
    if (compareReadout) {
      compareReadout.innerHTML = `<strong class="num">${clamped}%</strong> · <kbd>←</kbd><kbd>→</kbd>`;
    }
  }

  function updateSplitFromClientX(clientX) {
    if (!compareViewport) return;
    const rect = compareViewport.getBoundingClientRect();
    if (!rect.width) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(pct, false);
  }

  if (compareViewport) {
    compareViewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isDraggingSplit = true;
      compareViewport.classList.remove('is-animating');
      if (compareViewport.setPointerCapture) {
        try {
          compareViewport.setPointerCapture(e.pointerId);
        } catch (_) {}
      }
      updateSplitFromClientX(e.clientX);
    });

    compareViewport.addEventListener('pointermove', (e) => {
      if (!isDraggingSplit) return;
      updateSplitFromClientX(e.clientX);
    });

    const endDrag = (e) => {
      if (!isDraggingSplit) return;
      isDraggingSplit = false;
      if (compareViewport.releasePointerCapture) {
        try {
          compareViewport.releasePointerCapture(e.pointerId);
        } catch (_) {}
      }
    };

    compareViewport.addEventListener('pointerup', endDrag);
    compareViewport.addEventListener('pointercancel', endDrag);
  }

  if (compareHandle) {
    compareHandle.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      setSplit(50, true);
    });

    compareHandle.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 5 : 2;
      if (e.key === 'ArrowLeft' || e.key === '[') {
        e.preventDefault();
        setSplit(splitPct - (e.key === '[' ? 5 : step), false);
      } else if (e.key === 'ArrowRight' || e.key === ']') {
        e.preventDefault();
        setSplit(splitPct + (e.key === ']' ? 5 : step), false);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setSplit(0, true);
      } else if (e.key === 'End') {
        e.preventDefault();
        setSplit(100, true);
      }
    });
  }

  document.querySelectorAll('[data-split-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSplit(Number(btn.dataset.splitPreset), true);
    });
  });

  if (toggleAnnoBtn && compareAnnoSvg) {
    toggleAnnoBtn.addEventListener('click', () => {
      const next = !compareAnnoSvg.classList.contains('is-visible');
      compareAnnoSvg.classList.toggle('is-visible', next);
      if (compareAnnoTag) compareAnnoTag.classList.toggle('is-hidden-soft', !next);
      toggleAnnoBtn.classList.toggle('is-active', next);
      toggleAnnoBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
    });
  }

  /* ------------------------------------------------------------------------
     8. Interactive Lab ③: 8 Official Zero-Dependency Skills Live Stage
     Creator-clear descriptions backed 100% by manifest.json & engine audit
     ------------------------------------------------------------------------ */
  const SKILLS = {
    'expression-adjust': {
      name: '表情调节',
      version: 'v1.0.0',
      modeLabel: '指令模板',
      routeHint: '单向输出 → 可直连「识别人物」单人插槽',
      desc: '通过喜怒哀乐四轴精准调节人物表情；支持直连「识别人物」的指定插槽，单独改某一人且其余人物不动。',
      implTitle: '单人面部微调与像素保护',
      implText:
        '挂接「识别人物」单人插槽后自动激活三层防串改，并切换为仅放开面部区域的精细保护模式，让合照中其余人物保持 0 像素漂移。',
      state: { joy: 40, anger: 0, sorrow: 0, delight: 15 },
      controls: [
        { key: 'joy', label: '喜 · 欢喜', type: 'range', min: 0, max: 100, step: 5 },
        { key: 'anger', label: '怒 · 愤怒', type: 'range', min: 0, max: 100, step: 5 },
        { key: 'sorrow', label: '哀 · 哀伤', type: 'range', min: 0, max: 100, step: 5 },
        { key: 'delight', label: '乐 · 开怀', type: 'range', min: 0, max: 100, step: 5 },
      ],
      renderPreview(s) {
        const valence = (s.joy + s.delight * 1.2 - s.sorrow - s.anger * 0.8) / 100;
        const mouthCurve = Math.max(-22, Math.min(26, valence * 22));
        const mouthY = 66;
        const mouthOpen = Math.min(10, s.delight * 0.1);
        const browTilt = (s.anger * 0.11 - s.sorrow * 0.09).toFixed(1);
        const browLift = (s.joy * 0.04 + s.delight * 0.05).toFixed(1);
        const summary =
          s.joy + s.anger + s.sorrow + s.delight === 0
            ? '中性克制表情（基准态）'
            : [
                s.joy ? `喜 ${s.joy}` : '',
                s.anger ? `怒 ${s.anger}` : '',
                s.sorrow ? `哀 ${s.sorrow}` : '',
                s.delight ? `乐 ${s.delight}` : '',
              ]
                .filter(Boolean)
                .join(' · ');
        return `
          <div class="preview-visual">
            <svg class="expr-svg" viewBox="0 0 110 110" aria-hidden="true">
              <circle cx="55" cy="55" r="44" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.4" />
              <line x1="32" y1="${(38 - Number(browLift) - Number(browTilt)).toFixed(1)}" x2="45" y2="${(38 - Number(browLift) + Number(browTilt)).toFixed(1)}" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              <line x1="65" y1="${(38 - Number(browLift) + Number(browTilt)).toFixed(1)}" x2="78" y2="${(38 - Number(browLift) - Number(browTilt)).toFixed(1)}" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              <circle cx="39" cy="48" r="2.6" fill="currentColor" />
              <circle cx="71" cy="48" r="2.6" fill="currentColor" />
              <path d="M 37 ${mouthY} Q 55 ${(mouthY + mouthCurve).toFixed(1)} 73 ${mouthY}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
              ${
                mouthOpen > 2
                  ? `<path d="M 41 ${mouthY + 1} Q 55 ${(mouthY + mouthCurve + mouthOpen).toFixed(1)} 69 ${mouthY + 1}" fill="none" stroke="currentColor" stroke-width="1.4" opacity="0.55" stroke-linecap="round" />`
                  : ''
              }
            </svg>
            <div class="expr-bars mono">
              <span>喜 ${s.joy}</span><span>怒 ${s.anger}</span><span>哀 ${s.sorrow}</span><span>乐 ${s.delight}</span>
            </div>
          </div>
          <div class="preview-meta">
            <strong>实时情绪向量：${summary}</strong>
            <span>锁定五官身份、发型、服装与光照；可单独连入多人合影中某一人物插槽。</span>
          </div>
        `;
      },
    },
    'hd-upscale': {
      name: '高清修复',
      version: 'v2.0.0',
      modeLabel: '本地 GPU',
      routeHint: '纯本地离线超分 · 零 API 额度消耗',
      desc: '本地 Real-ESRGAN 模型将图片真实放大至 2K 或 4K 无损输出，保留原图构图与色调，缓存后可离线运行。',
      implTitle: '本地 GPU 超分与 4 级黑图自愈',
      implText:
        '内置跨平台 MIT Real-ESRGAN 引擎（macOS Metal / Windows Vulkan），首跑按需缓存离线模型；遇到老显卡或驱动静默出黑图时，毫秒采样拦截并自动降级 FP32 或多核 CPU 兜底。',
      state: { targetRes: '4K', model: 'realesrgan-x4plus' },
      controls: [
        {
          key: 'targetRes',
          label: '目标分辨率',
          type: 'select',
          options: [
            { value: '2K', label: '2K (2048px)' },
            { value: '4K', label: '4K (4096px)' },
          ],
        },
        {
          key: 'model',
          label: '超分模型',
          type: 'select',
          options: [
            { value: 'realesrgan-x4plus', label: '通用写实' },
            { value: 'realesrgan-x4plus-anime', label: '插画动漫' },
            { value: 'realesr-animevideov3', label: '极速轻量' },
          ],
        },
      ],
      renderPreview(s) {
        const is4K = s.targetRes === '4K';
        const dstSize = is4K ? 102 : 76;
        const dimLabel = is4K ? '4096×4096' : '2048×2048';
        const mult = is4K ? '16× 像素量' : '4× 像素量';
        const modelNames = {
          'realesrgan-x4plus': '通用写实模型',
          'realesrgan-x4plus-anime': '插画动漫模型',
          'realesr-animevideov3': '极速轻量模型',
        };
        return `
          <div class="preview-visual">
            <div class="upscale-grid mono">
              <div class="upscale-box upscale-box-src">1K</div>
              <div class="upscale-box upscale-box-dst" style="width:${dstSize}px;height:${dstSize}px;">
                ${s.targetRes}
              </div>
            </div>
            <span class="mono" style="font-size:12px;color:var(--text-faint);">1024² → ${dimLabel}（${mult}）</span>
          </div>
          <div class="preview-meta">
            <strong>${modelNames[s.model]}（${s.targetRes}）</strong>
            <span>4 级自愈保护：GPU 加速 → 毫秒黑图检测 → FP32 安全降级 → 多核 CPU 兜底。</span>
          </div>
        `;
      },
    },
    'gpt-demaze-local': {
      name: 'GPT 迷宫纹去噪',
      version: 'v1.2.0',
      modeLabel: '本地像素',
      routeHint: '纯本地频域算法 · 秒级处理 · 0 变色',
      desc: '零变色消除 ChatGPT 迷宫纹、玻璃碎纹与渐变色带，纯本地像素秒级处理，原封保留滤镜、五官与轮廓。',
      implTitle: '纯本地频域滤波与尖峰保护',
      implText:
        '无需调用任何云端模型：依次去除 2×2 细网格、用二维频域变换定向衰减中频迷宫环（完整保留发丝与文字尖峰）、清除孤立亮斑并平滑暗部 8-bit 渐变色带。',
      state: { strength: 60, force: true },
      controls: [
        { key: 'strength', label: '去噪强度', type: 'range', min: 20, max: 100, step: 5 },
        { key: 'force', label: '强制处理', type: 'toggle' },
      ],
      renderPreview(s) {
        const drop = (s.strength / 100) * 30;
        const midY = (34 + drop).toFixed(1);
        return `
          <div class="preview-visual">
            <svg class="fft-svg" viewBox="0 0 220 92" aria-hidden="true">
              <line x1="12" y1="78" x2="208" y2="78" stroke="currentColor" stroke-opacity="0.22" stroke-width="1" />
              <path d="M 16 26 C 48 28, 72 20, 102 32 C 122 40, 146 58, 174 62 L 204 72" fill="none" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.4" stroke-dasharray="4 3" />
              <path d="M 16 26 C 48 34, 76 ${midY}, 106 ${midY} C 126 58, 146 66, 168 68 L 178 24 L 186 70 L 204 74" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
              <text x="68" y="16" font-size="9.5" fill="currentColor" opacity="0.62">中频迷宫纹衰减</text>
              <text x="150" y="16" font-size="9.5" fill="currentColor" opacity="0.88">发丝尖峰保留</text>
            </svg>
          </div>
          <div class="preview-meta">
            <strong>去噪强度：${s.strength}% · ${s.force ? '强制执行' : '按需触发'}</strong>
            <span>纯本地像素秒出，零额度消耗，原封锁死原有色温、五官与锐利边缘。</span>
          </div>
        `;
      },
    },
    'material-regen-denoise': {
      name: '材质重生去噪',
      version: 'v1.3.0',
      modeLabel: '识图重绘',
      routeHint: '先识图再跨模型重绘 · 后置 72% 频率锁色',
      desc: '先识图定制提示词再重构表面肌理，并用频率分离锁定原图滤镜与光影，深度清除脏感噪点与暗部颗粒。',
      implTitle: '三段闭环：重构肌理且锁死原图滤镜',
      implText:
        '先由视觉模型拆解主体与材质结构，再跨模型避坑重绘洁净肌理，最后以频率分离把原图光场反差与色彩滤镜精确锁回成品，避免洗成平淡棚拍白光。',
      state: { subjectMode: 'auto', preferCrossModel: true },
      controls: [
        {
          key: 'subjectMode',
          label: '主体策略',
          type: 'select',
          options: [
            { value: 'auto', label: '自动' },
            { value: 'portrait', label: '人物' },
            { value: 'product', label: '产品' },
            { value: 'both', label: '人+物' },
          ],
        },
        { key: 'preferCrossModel', label: '优先跨模型重绘', type: 'toggle' },
      ],
      renderPreview(s) {
        const modeMap = { auto: '自动识别主体', portrait: '皮肤与织物肌理', product: '产品洁净表面', both: '人物+产品双修' };
        return `
          <div class="preview-visual mono" style="font-size:12.5px;align-items:stretch;">
            <div style="padding:8px 10px;border:1px solid var(--hairline-strong);border-radius:8px;background:var(--surface);">
              1. 识图分析 → ${modeMap[s.subjectMode]}
            </div>
            <div style="padding:8px 10px;border:1px solid var(--hairline-strong);border-radius:8px;background:var(--surface);">
              2. ${s.preferCrossModel ? '跨模型避坑重绘' : '同模型肌理重构'}
            </div>
            <div style="padding:8px 10px;border:1px solid var(--text);border-radius:8px;background:var(--surface);">
              3. 频率分离锁回原图光影与色温
            </div>
          </div>
          <div class="preview-meta">
            <strong>深度去脏，不洗电影滤镜</strong>
            <span>清除涂抹脏感、指纹划痕与暗部颗粒，同时完整守住原画风气氛。</span>
          </div>
        `;
      },
    },
    'remove-background': {
      name: '移除背景',
      version: 'v1.0.0',
      modeLabel: '指令模板',
      routeHint: '抠出主体 → 替换纯白 / 浅灰 / 深灰纯色底',
      desc: '精准抠出人物或商品主体，保留发丝边缘与原始质感，一键替换为纯白、浅灰或深灰纯色背景。',
      implTitle: '发丝保留与棚拍纯底替换',
      implText:
        '声明式指令模板：严格锁定主体位置比例、五官与材质，替换目标三色纯底并可选保留柔和接地影（注：当前输出纯色底图，不直出透明 Alpha PNG）。',
      state: { bgStyle: 'white', keepShadow: 'soft' },
      controls: [
        {
          key: 'bgStyle',
          label: '目标底色',
          type: 'select',
          options: [
            { value: 'white', label: '纯白' },
            { value: 'light-gray', label: '浅灰' },
            { value: 'dark', label: '深灰' },
          ],
        },
        {
          key: 'keepShadow',
          label: '阴影处理',
          type: 'select',
          options: [
            { value: 'none', label: '完全去背' },
            { value: 'soft', label: '柔和接地影' },
          ],
        },
      ],
      renderPreview(s) {
        const bgMap = { white: '#FFFFFF', 'light-gray': '#E5E5E5', dark: '#262626' };
        const nameMap = { white: '纯白 #FFFFFF', 'light-gray': '浅中性灰', dark: '深炭灰展陈底' };
        return `
          <div class="preview-visual">
            <div class="bg-swatch-stage" style="background:${bgMap[s.bgStyle]};">
              <div class="bg-subject-silhouette ${s.keepShadow === 'soft' ? 'has-shadow' : ''}"></div>
            </div>
          </div>
          <div class="preview-meta">
            <strong>目标底色：${nameMap[s.bgStyle]} · ${s.keepShadow === 'soft' ? '柔和接地影' : '完全去背'}</strong>
            <span>完整保留发丝毛边与主体质感，如实输出纯色棚拍底图。</span>
          </div>
        `;
      },
    },
    'banana-color-fix': {
      name: 'Banana 偏粉校色',
      version: 'v1.1.0',
      modeLabel: '本地像素',
      routeHint: '纯本地像素校准 · 以原底图为色彩锚点',
      desc: '修复 Nano Banana 多轮改图累积的偏粉与色温漂移；自动对齐原底图还原中性色调，不影响有意改色。',
      implTitle: '暗 / 中 / 亮三区中性色温回拉',
      implText:
        '自动过滤掉被重绘的主体区域，仅在未改动区域分别拟合暗部、中间调与高光的色偏并反向补偿；若整图大幅主动调色则自动跳过防误伤。',
      state: { colorStrength: 100, forceColor: false },
      controls: [
        { key: 'colorStrength', label: '校色力度', type: 'range', min: 30, max: 100, step: 10 },
        { key: 'forceColor', label: '强力校色', type: 'toggle' },
      ],
      renderPreview(s) {
        const markerPos = (84 - (s.colorStrength / 100) * 34).toFixed(1);
        const residual = ((100 - s.colorStrength) * 0.08).toFixed(1);
        return `
          <div class="preview-visual">
            <div class="lab-meter">
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-faint);" class="mono">
                <span>冷绿 (-a*)</span>
                <span>中性锚点 (0)</span>
                <span>偏粉 (+a*)</span>
              </div>
              <div class="lab-bar-track">
                <span class="lab-bar-marker" style="left:${markerPos}%;"></span>
              </div>
              <div class="mono" style="font-size:12px;text-align:center;color:var(--text-muted);">
                残留偏粉漂移 Δa* ≈ +${residual} · ${s.forceColor ? '强力三区对齐' : '保护主动改色'}
              </div>
            </div>
          </div>
          <div class="preview-meta">
            <strong>CIE LAB 三区色温校准（${s.colorStrength}%）</strong>
            <span>纯本地秒出，两端高光与暗黑平滑衰减，不产生色阶断层。</span>
          </div>
        `;
      },
    },
    'character-turnaround': {
      name: '角色三视图',
      version: 'v1.1.0',
      modeLabel: '指令模板',
      routeHint: '横向并排生成正 / 侧 / 背完整全身设定图',
      desc: '根据参考角色横向并排生成正面、侧面、背面完整全身设定图，保持五官、发型、服饰与头身比例统一。',
      implTitle: '三视角一致性与完整头脚约束',
      implText:
        '内置正/正侧/背三视角结构一致性与防切头切脚负向约束，支持自然全身站立及便于 3D 建模观察服装剪裁的对称 A-Pose。',
      state: { bgStyle: 'neutral', poseStyle: 'a-pose' },
      controls: [
        {
          key: 'bgStyle',
          label: '设定背景',
          type: 'select',
          options: [
            { value: 'white', label: '纯白' },
            { value: 'neutral', label: '浅灰' },
            { value: 'dark', label: '深灰' },
          ],
        },
        {
          key: 'poseStyle',
          label: '站立姿态',
          type: 'select',
          options: [
            { value: 'standing', label: '自然站立' },
            { value: 'a-pose', label: 'A-Pose' },
          ],
        },
      ],
      renderPreview(s) {
        const bgMap = { white: '#FFFFFF', neutral: '#E5E5E5', dark: '#242424' };
        const fgMap = { white: '#262626', neutral: '#262626', dark: '#E5E5E5' };
        const armSpread = s.poseStyle === 'a-pose' ? '14' : '6';
        return `
          <div class="preview-visual">
            <div class="turnaround-trio" style="background:${bgMap[s.bgStyle]};color:${fgMap[s.bgStyle]};">
              ${['正面', '正侧', '背面']
                .map(
                  (lbl, idx) => `
                <div class="turnaround-fig mono">
                  <svg width="42" height="62" viewBox="0 0 42 62" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
                    <circle cx="21" cy="10" r="5" />
                    <line x1="21" y1="15" x2="21" y2="38" />
                    ${
                      idx === 1
                        ? `<line x1="21" y1="20" x2="26" y2="34" />`
                        : `<line x1="21" y1="19" x2="${21 - Number(armSpread)}" y2="33" /><line x1="21" y1="19" x2="${21 + Number(armSpread)}" y2="33" />`
                    }
                    <line x1="21" y1="38" x2="${idx === 1 ? 19 : 16}" y2="56" />
                    <line x1="21" y1="38" x2="${idx === 1 ? 23 : 26}" y2="56" />
                  </svg>
                  <span>${lbl}</span>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
          <div class="preview-meta">
            <strong>姿态：${s.poseStyle === 'a-pose' ? '对称 A-Pose' : '自然全身站立'}</strong>
            <span>锁定同一套头身比例、服饰配饰与鞋履细节，完整从头到脚入画。</span>
          </div>
        `;
      },
    },
    'gpt-clean-redraw': {
      name: 'GPT 去噪洗图',
      version: 'v1.1.0',
      modeLabel: '指令模板',
      routeHint: '3 档细节保留 · 默认跨模型 + 后置锁色',
      desc: '按 3 档细节保留策略跨模型重绘洗图，清理 GPT 闪光噪点、微碎颗粒与过锐化边缘，避免同款噪点复发。',
      implTitle: '跨模型避坑洗图与氛围锁定',
      implText:
        '按 3 档细节保留策略智能跨模型重绘以防止同款迷宫纹复发，重绘完成后自动叠加 72% 频率分离锁色保住原图色温与光影气氛。',
      state: { detailLevel: '2', preferCrossModel: true },
      controls: [
        {
          key: 'detailLevel',
          label: '细节保留档位',
          type: 'select',
          options: [
            { value: '1', label: '极简干净' },
            { value: '2', label: '均衡去噪' },
            { value: '3', label: '保留质感' },
          ],
        },
        { key: 'preferCrossModel', label: '优先跨模型', type: 'toggle' },
      ],
      renderPreview(s) {
        const descMap = {
          '1': '强力清除迷宫纹、闪光点与过锐化白边，画面极简通透',
          '2': '仅定向剔除 GPT 伪影与脏感涂抹，平衡干净度与画风肌理',
          '3': '最大程度保留文字、材质颗粒与原始细节，精准剔除人工网格',
        };
        return `
          <div class="preview-visual mono" style="font-size:12.5px;align-items:stretch;">
            <div style="display:flex;justify-content:space-between;padding:8px 10px;border:1px solid var(--hairline-strong);border-radius:8px;background:var(--surface);">
              <span>细节保留档位</span><strong>第 ${s.detailLevel} / 3 档</strong>
            </div>
            <div style="display:flex;justify-content:space-between;padding:8px 10px;border:1px solid var(--hairline-strong);border-radius:8px;background:var(--surface);">
              <span>跨模型洗图</span><strong>${s.preferCrossModel ? '已启用' : '关闭'}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;padding:8px 10px;border:1px solid var(--text);border-radius:8px;background:var(--surface);">
              <span>后置锁色</span><strong>72% 频率分离</strong>
            </div>
          </div>
          <div class="preview-meta">
            <strong>策略说明</strong>
            <span>${descMap[s.detailLevel]}</span>
          </div>
        `;
      },
    },
  };

  const snModeBadge = document.getElementById('snModeBadge');
  const snTitle = document.getElementById('snTitle');
  const snVer = document.getElementById('snVer');
  const snDesc = document.getElementById('snDesc');
  const snControls = document.getElementById('snControls');
  const snRouteHint = document.getElementById('snRouteHint');
  const snImplTitle = document.getElementById('snImplTitle');
  const snImplText = document.getElementById('snImplText');
  const skillOutputPreview = document.getElementById('skillOutputPreview');
  const skillLiveStage = document.getElementById('skillLiveStage');
  const skillShotStage = document.getElementById('skillShotStage');

  let activeSkillId = 'expression-adjust';

  function renderSkillPreviewOnly(skill) {
    if (skillOutputPreview) {
      skillOutputPreview.innerHTML = skill.renderPreview(skill.state);
    }
  }

  function renderSkillNode(skillId) {
    const skill = SKILLS[skillId];
    if (!skill) return;
    activeSkillId = skillId;

    document.querySelectorAll('.skill-item').forEach((btn) => {
      const isAct = btn.dataset.skill === skillId;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });

    if (snModeBadge) snModeBadge.textContent = skill.modeLabel;
    if (snTitle) snTitle.textContent = skill.name;
    if (snVer) snVer.textContent = skill.version;
    if (snDesc) snDesc.textContent = skill.desc;
    if (snRouteHint) snRouteHint.textContent = skill.routeHint;
    if (snImplTitle) snImplTitle.textContent = skill.implTitle;
    if (snImplText) snImplText.textContent = skill.implText;

    if (snControls) {
      snControls.innerHTML = '';
      skill.controls.forEach((ctrl) => {
        if (ctrl.type === 'range') {
          const row = document.createElement('div');
          row.className = 'ctrl-row';
          const valSpan = document.createElement('span');
          valSpan.className = 'ctrl-val';
          valSpan.textContent = String(skill.state[ctrl.key]);

          const label = document.createElement('label');
          label.className = 'ctrl-label';
          label.innerHTML = `<span>${ctrl.label}</span>`;
          label.appendChild(valSpan);

          const input = document.createElement('input');
          input.type = 'range';
          input.className = 'ctrl-range';
          input.min = String(ctrl.min);
          input.max = String(ctrl.max);
          input.step = String(ctrl.step);
          input.value = String(skill.state[ctrl.key]);
          input.setAttribute('aria-label', `${skill.name} ${ctrl.label}`);
          input.addEventListener('input', () => {
            skill.state[ctrl.key] = Number(input.value);
            valSpan.textContent = input.value;
            renderSkillPreviewOnly(skill);
          });

          row.appendChild(label);
          row.appendChild(input);
          snControls.appendChild(row);
        } else if (ctrl.type === 'select') {
          const row = document.createElement('div');
          row.className = 'ctrl-row';
          const label = document.createElement('div');
          label.className = 'ctrl-label';
          label.textContent = ctrl.label;

          const seg = document.createElement('div');
          seg.className = 'ctrl-seg';
          ctrl.options.forEach((opt) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `ctrl-seg-btn ${skill.state[ctrl.key] === opt.value ? 'is-active' : ''}`;
            b.textContent = opt.label;
            b.addEventListener('click', () => {
              skill.state[ctrl.key] = opt.value;
              seg.querySelectorAll('.ctrl-seg-btn').forEach((other) => {
                other.classList.toggle('is-active', other === b);
              });
              renderSkillPreviewOnly(skill);
            });
            seg.appendChild(b);
          });

          row.appendChild(label);
          row.appendChild(seg);
          snControls.appendChild(row);
        } else if (ctrl.type === 'toggle') {
          const row = document.createElement('div');
          row.className = 'ctrl-row-inline';
          const label = document.createElement('span');
          label.className = 'ctrl-label';
          label.textContent = ctrl.label;

          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.role = 'switch';
          toggle.className = 'ctrl-toggle';
          toggle.setAttribute('aria-label', `${skill.name} ${ctrl.label}`);
          toggle.setAttribute('aria-checked', skill.state[ctrl.key] ? 'true' : 'false');
          toggle.addEventListener('click', () => {
            skill.state[ctrl.key] = !skill.state[ctrl.key];
            toggle.setAttribute('aria-checked', skill.state[ctrl.key] ? 'true' : 'false');
            renderSkillPreviewOnly(skill);
          });

          row.appendChild(label);
          row.appendChild(toggle);
          snControls.appendChild(row);
        }
      });
    }

    renderSkillPreviewOnly(skill);
  }

  function applySkillView(view) {
    const groupEl = sliderGroups.get('skillView');
    if (groupEl) {
      groupEl.querySelectorAll('.capsule-tab').forEach((tab) => {
        tab.setAttribute('aria-selected', tab.dataset.skillView === view ? 'true' : 'false');
      });
      updateCapsuleSlider(groupEl);
    }
    const isShot = view === 'shot';
    if (skillLiveStage) {
      skillLiveStage.hidden = isShot;
      skillLiveStage.classList.toggle('is-hidden', isShot);
    }
    if (skillShotStage) {
      skillShotStage.hidden = !isShot;
      skillShotStage.classList.toggle('is-hidden', !isShot);
    }
  }

  document.querySelectorAll('.skill-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      renderSkillNode(btn.dataset.skill);
      applySkillView('live');
    });
  });

  document.querySelectorAll('[data-slider-group="skillView"] .capsule-tab').forEach((tab) => {
    tab.addEventListener('click', () => applySkillView(tab.dataset.skillView));
  });

  renderSkillNode(activeSkillId);

  /* ------------------------------------------------------------------------
     9. Accessible Screenshot Zoom Modal (Dynamically Mounts <img> — Zero Empty src)
     ------------------------------------------------------------------------ */
  const zoomModal = document.getElementById('zoomModal');
  const zoomMediaWrap = document.getElementById('zoomMediaWrap');
  const zoomCaption = document.getElementById('zoomCaption');
  const zoomCloseBtn = document.getElementById('zoomCloseBtn');
  let lastTriggerEl = null;

  function openZoom(src, alt, caption, triggerEl) {
    if (!zoomModal || !zoomMediaWrap) return;
    lastTriggerEl = triggerEl || document.activeElement;
    zoomMediaWrap.innerHTML = '';
    const img = document.createElement('img');
    img.className = 'zoom-img';
    img.src = src;
    img.alt = alt || caption || '';
    zoomMediaWrap.appendChild(img);

    if (zoomCaption) zoomCaption.textContent = caption || alt || '';
    zoomModal.hidden = false;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      zoomModal.classList.add('is-open');
      if (zoomCloseBtn) zoomCloseBtn.focus();
    });
  }

  function closeZoom() {
    if (!zoomModal || zoomModal.hidden) return;
    zoomModal.classList.remove('is-open');
    document.body.style.overflow = '';
    const finish = () => {
      if (!zoomModal.classList.contains('is-open')) {
        zoomModal.hidden = true;
        if (zoomMediaWrap) zoomMediaWrap.innerHTML = '';
      }
      if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
        lastTriggerEl.focus();
      }
      lastTriggerEl = null;
    };
    if (prefersReducedMotion()) {
      finish();
    } else {
      zoomModal.addEventListener('transitionend', finish, { once: true });
      setTimeout(finish, 260);
    }
  }

  document.querySelectorAll('.shot-frame[data-zoomable]').forEach((frame) => {
    const triggerZoom = (triggerEl) => {
      if (!frame.classList.contains('has-loaded')) return;
      const isLight = htmlEl.getAttribute('data-theme') === 'light';
      const img =
        frame.querySelector(isLight ? '.shot-theme-light' : '.shot-theme-dark') ||
        frame.querySelector('.shot-img');
      if (!img || !img.complete || img.naturalWidth === 0) return;
      openZoom(img.currentSrc || img.src, img.alt, frame.dataset.caption, triggerEl);
    };

    frame.addEventListener('click', (e) => {
      const btn = e.target.closest('.shot-zoom-btn');
      triggerZoom(btn || frame);
    });
  });

  if (zoomCloseBtn) zoomCloseBtn.addEventListener('click', closeZoom);
  document.querySelectorAll('[data-zoom-close]').forEach((el) => {
    el.addEventListener('click', closeZoom);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && zoomModal && !zoomModal.hidden) {
      e.preventDefault();
      closeZoom();
    }
  });
})();
