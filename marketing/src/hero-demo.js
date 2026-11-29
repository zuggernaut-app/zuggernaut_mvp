(function () {
        document.documentElement.classList.remove('no-js');

        const DURATION_S = 11;
        const TIP_OFFSET_X = 4;
        const TIP_OFFSET_Y = 4;

        /** Single source of truth for CSS + cursor (percent of loop). */
        const TIMELINE = {
          typingStart: 4,
          typingEnd: 22,
          holdEnd: 92,
          websiteFocusStart: 3,
          websiteFocusEnd: 23,
          objectiveFocusStart: 24,
          objectiveFocusEnd: 38,
          dropdownOpenStart: 26,
          dropdownOpenEnd: 37,
          optionHighlightStart: 32,
          optionHighlightEnd: 37,
          placeholderHideAt: 33,
          valueShowAt: 33,
          chevronOpenStart: 26,
          chevronOpenEnd: 37,
          createPressStart: 40,
          createPressEnd: 44,
          loadingStart: 41,
          loadingEnd: 66,
          loadingTextSwitch: 53.5,
          serpRevealStart: 68,
          cursor: {
            fadeIn: 2,
            websiteFrom: 2,
            websiteTo: 22,
            objectiveMove: 24,
            objectiveClick: 27,
            optionClick: 30,
            optionHoldEnd: 37,
            createMove: 40,
            createClick: 42,
            restFrom: 67,
            restTo: 92,
            fadeOut: 98,
          },
        };

        const pct = (n) => `${n}%`;

        const CALL_ICON = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24 11.36 11.36 0 0 0 3.56.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.36 11.36 0 0 0 .57 3.56 1 1 0 0 1-.25 1.01l-2.2 2.2z"/></svg>`;
        const FORM_ICON = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm-1 2 5 5h-5V4zM8 13h8v2H8v-2zm0 4h5v2H8v-2z"/></svg>`;

        const OBJECTIVES = {
          calls: {
            label: 'Get phone calls',
            verb: 'Call',
            icon: CALL_ICON,
          },
          forms: {
            label: 'Get form submissions',
            verb: 'Get quote',
            icon: FORM_ICON,
          },
        };

        function buildCtaHtml(objectiveKey, businessName) {
          const objective = OBJECTIVES[objectiveKey];
          const textInner =
            objectiveKey === 'calls'
              ? `<span class="serp-ad__call-verb">${objective.verb}</span> ${businessName}`
              : `<span class="serp-ad__call-verb">${objective.verb}</span>`;
          return `<span class="serp-ad__call-icon-wrap">${objective.icon}</span><span class="serp-ad__call-text">${textInner}</span>`;
        }

        const BUSINESSES = [
          {
            website: 'harbor-plumbing.example',
            name: 'Harbor Plumbing (Demo)',
            title: 'Same-Day Plumbing Near You',
            desc: 'Licensed local plumbers. Emergency repairs and installs.',
            hue: 174,
          },
          {
            website: 'oak-dental.example',
            name: 'Oak Street Dental (Demo)',
            title: 'Gentle Family Dentist Near You',
            desc: 'New patients welcome. Cleanings, crowns, and cosmetic care.',
            hue: 210,
          },
          {
            website: 'summit-hvac.example',
            name: 'Summit HVAC Pros (Demo)',
            title: 'AC Repair & Heating Service',
            desc: 'Fast service for heating and cooling. Licensed technicians.',
            hue: 28,
          },
          {
            website: 'bellas-bakery.example',
            name: "Bella's Bakery (Demo)",
            title: 'Custom Cakes & Catering',
            desc: 'Wedding cakes, pastries, and event catering made fresh daily.',
            hue: 340,
          },
          {
            website: 'green-lawn.example',
            name: 'Green Lawn Co (Demo)',
            title: 'Lawn Care & Landscaping',
            desc: 'Weekly mowing, fertilizing, and seasonal cleanups.',
            hue: 120,
          },
          {
            website: 'metro-electric.example',
            name: 'Metro Electric (Demo)',
            title: 'Licensed Electrician Near You',
            desc: 'Panel upgrades, EV chargers, and emergency electrical repair.',
            hue: 45,
          },
          {
            website: 'riverside-vet.example',
            name: 'Riverside Vet (Demo)',
            title: 'Trusted Veterinary Care',
            desc: 'Wellness exams, vaccines, and urgent care for dogs and cats.',
            hue: 260,
          },
          {
            website: 'cedar-roofing.example',
            name: 'Cedar Roofing (Demo)',
            title: 'Roof Repair & Replacement',
            desc: 'Storm damage, inspections, and free estimates.',
            hue: 15,
          },
        ];

        const state = {
          businessIndex: -1,
          objectiveKey: '',
          paused: false,
          autoPaused: false,
          measuring: false,
        };

        function pickDifferent(poolSize, lastIndex) {
          if (poolSize <= 1) return 0;
          let index = Math.floor(Math.random() * poolSize);
          while (index === lastIndex) {
            index = Math.floor(Math.random() * poolSize);
          }
          return index;
        }

        function pickObjectiveKey(lastKey) {
          const keys = Object.keys(OBJECTIVES);
          if (keys.length <= 1) return keys[0];
          let key = keys[Math.floor(Math.random() * keys.length)];
          while (key === lastKey) {
            key = keys[Math.floor(Math.random() * keys.length)];
          }
          return key;
        }

        function shufflePair(a, b) {
          return Math.random() < 0.5 ? [a, b] : [b, a];
        }

        function buildCharKeyframes(charCount) {
          if (charCount === 0) return '';
          const { typingStart, typingEnd, holdEnd } = TIMELINE;
          const step = (typingEnd - typingStart) / charCount;
          const rules = [];
          for (let i = 0; i < charCount; i++) {
            const show = typingStart + i * step;
            const visible = show + step * 0.85;
            const p = (n) => `${n.toFixed(2)}%`;
            rules.push(`@keyframes demo-char-${i} {
        0%, ${p(show)} { opacity: 0; }
        ${p(visible)}, ${p(holdEnd)} { opacity: 1; }
        100% { opacity: 0; }
      }
      .demo__char:nth-child(${i + 1}) { animation-name: demo-char-${i}; }`);
          }
          return rules.join('\n');
        }

        function buildDemoKeyframes(charCount) {
          const T = TIMELINE;
          const dur = `${DURATION_S}s`;

          return `
      .demo--running .demo__input { animation: input-focus-website ${dur} infinite; }
      .demo--running .demo__select { animation: input-focus-objective ${dur} infinite; }
      .demo--running .demo__select-placeholder { animation: placeholder-hide ${dur} infinite; }
      .demo--running .demo__select-value { animation: value-show ${dur} infinite; }
      .demo--running .demo__select-chevron { animation: chevron-open ${dur} infinite; }
      .demo--running .demo__dropdown { animation: dropdown-open ${dur} infinite; }
      .demo--running .demo__dropdown .is-selected { animation: option-highlight ${dur} infinite; }
      .demo--running .demo-btn--create { animation: create-press ${dur} infinite; }
      .demo--running .demo__loading { animation: loading-show ${dur} infinite; }
      .demo--running .demo__loading-text--build { animation: loading-text-build ${dur} infinite; }
      .demo--running .demo__loading-text--review { animation: loading-text-review ${dur} infinite; }
      .demo--running .serp-ad { animation: serp-reveal ${dur} infinite; }
      .demo--running .demo__char {
        animation-duration: ${dur};
        animation-iteration-count: infinite;
        animation-timing-function: linear;
      }
      .demo--running .cursor { animation: cursor-path ${dur} infinite; }

      @keyframes input-focus-website {
        0%, ${pct(T.websiteFocusStart)} { border-color: var(--color-border); box-shadow: none; }
        ${pct(T.websiteFocusStart + 1)}, ${pct(T.websiteFocusEnd)} { border-color: var(--color-accent); box-shadow: 0 0 0 2px var(--color-accent-soft); }
        ${pct(T.websiteFocusEnd + 1)}, 100% { border-color: var(--color-border); box-shadow: none; }
      }
      @keyframes input-focus-objective {
        0%, ${pct(T.objectiveFocusStart - 1)} { border-color: var(--color-border); box-shadow: none; }
        ${pct(T.objectiveFocusStart)}, ${pct(T.objectiveFocusEnd)} { border-color: var(--color-accent); box-shadow: 0 0 0 2px var(--color-accent-soft); }
        ${pct(T.objectiveFocusEnd + 1)}, 100% { border-color: var(--color-border); box-shadow: none; }
      }
      @keyframes placeholder-hide {
        0%, ${pct(T.placeholderHideAt - 1)} { opacity: 1; }
        ${pct(T.placeholderHideAt)}, ${pct(T.holdEnd)} { opacity: 0; }
        100% { opacity: 1; }
      }
      @keyframes value-show {
        0%, ${pct(T.valueShowAt - 1)} { opacity: 0; }
        ${pct(T.valueShowAt)}, ${pct(T.holdEnd)} { opacity: 1; }
        100% { opacity: 0; }
      }
      @keyframes chevron-open {
        0%, ${pct(T.chevronOpenStart - 1)} { transform: rotate(0deg); }
        ${pct(T.chevronOpenStart)}, ${pct(T.chevronOpenEnd)} { transform: rotate(180deg); }
        ${pct(T.chevronOpenEnd + 1)}, 100% { transform: rotate(0deg); }
      }
      @keyframes dropdown-open {
        0%, ${pct(T.dropdownOpenStart - 1)} { opacity: 0; transform: translateY(-4px); }
        ${pct(T.dropdownOpenStart)}, ${pct(T.dropdownOpenEnd)} { opacity: 1; transform: none; }
        ${pct(T.dropdownOpenEnd + 1)}, 100% { opacity: 0; transform: translateY(-4px); }
      }
      @keyframes option-highlight {
        0%, ${pct(T.optionHighlightStart - 1)} { background: transparent; color: var(--color-text); font-weight: 400; }
        ${pct(T.optionHighlightStart)}, ${pct(T.optionHighlightEnd)} { background: var(--color-accent-soft); color: #0f766e; font-weight: 600; }
        ${pct(T.optionHighlightEnd + 1)}, 100% { background: transparent; color: var(--color-text); font-weight: 400; }
      }
      @keyframes create-press {
        0%, ${pct(T.createPressStart - 1)} { filter: none; }
        ${pct(T.createPressStart)}, ${pct(T.createPressEnd)} { filter: brightness(0.88); }
        ${pct(T.createPressEnd + 1)}, 100% { filter: none; }
      }
      @keyframes loading-show {
        0%, ${pct(T.loadingStart - 1)} { opacity: 0; }
        ${pct(T.loadingStart)}, ${pct(T.loadingEnd)} { opacity: 1; }
        ${pct(T.loadingEnd + 1)}, 100% { opacity: 0; }
      }
      @keyframes loading-text-build {
        0%, ${pct(T.loadingStart - 1)} { opacity: 0; }
        ${pct(T.loadingStart)}, ${pct(T.loadingTextSwitch - 0.5)} { opacity: 1; }
        ${pct(T.loadingTextSwitch)}, 100% { opacity: 0; }
      }
      @keyframes loading-text-review {
        0%, ${pct(T.loadingTextSwitch - 1)} { opacity: 0; }
        ${pct(T.loadingTextSwitch)}, ${pct(T.loadingEnd)} { opacity: 1; }
        ${pct(T.loadingEnd + 1)}, 100% { opacity: 0; }
      }
      @keyframes serp-reveal {
        0%, ${pct(T.serpRevealStart - 1)} { opacity: 0; transform: translateY(8px); }
        ${pct(T.serpRevealStart)}, ${pct(T.holdEnd)} { opacity: 1; transform: none; }
        100% { opacity: 0; transform: translateY(6px); }
      }
      ${buildCharKeyframes(charCount)}
      `;
        }

        function renderTypedUrl(website) {
          const typed = document.querySelector('.demo__typed');
          if (!typed) return;
          typed.textContent = '';
          for (const ch of website) {
            const span = document.createElement('span');
            span.className = 'demo__char';
            span.textContent = ch;
            typed.appendChild(span);
          }
        }

        function renderObjectiveDropdown(selectedKey) {
          const dropdown = document.querySelector('.demo__dropdown');
          const valueEl = document.querySelector('.demo__select-value');
          if (!dropdown || !valueEl) return;

          const otherKey = selectedKey === 'calls' ? 'forms' : 'calls';
          const [first, second] = shufflePair(selectedKey, otherKey);

          dropdown.innerHTML = '';
          for (const key of [first, second]) {
            const li = document.createElement('li');
            li.textContent = OBJECTIVES[key].label;
            li.dataset.objective = key;
            if (key === selectedKey) li.classList.add('is-selected');
            dropdown.appendChild(li);
          }
          valueEl.textContent = OBJECTIVES[selectedKey].label;
        }

        function renderSerpAd(business, objectiveKey) {
          const favicon = document.querySelector('.serp-ad__favicon');
          const nameEl = document.querySelector('.serp-ad__name');
          const domainEl = document.querySelector('.serp-ad__domain');
          const titleEl = document.querySelector('.serp-ad__title');
          const descEl = document.querySelector('.serp-ad__desc');
          const ctaEl = document.querySelector('.serp-ad__call');
          if (!favicon || !nameEl || !domainEl || !titleEl || !descEl || !ctaEl) return;

          favicon.style.background = `linear-gradient(135deg, hsl(${business.hue} 55% 38%), hsl(${business.hue} 65% 48%))`;
          nameEl.textContent = business.name;
          domainEl.textContent = `https://${business.website}`;
          titleEl.textContent = business.title;
          descEl.textContent = business.desc;
          ctaEl.innerHTML = buildCtaHtml(objectiveKey, business.name);
        }

        function applyScenario(businessIndex, objectiveKey) {
          const business = BUSINESSES[businessIndex];
          renderTypedUrl(business.website);
          renderObjectiveDropdown(objectiveKey);
          renderSerpAd(business, objectiveKey);
          injectKeyframes(business.website.length);
          if (document.querySelector('.demo--running')) {
            scheduleMeasureAtLoopStart();
          }
        }

        function applyRandomScenario() {
          state.businessIndex = pickDifferent(BUSINESSES.length, state.businessIndex);
          state.objectiveKey = pickObjectiveKey(state.objectiveKey);
          applyScenario(state.businessIndex, state.objectiveKey);
        }

        function tipPoint(demoRect, targetRect, anchorX) {
          const x =
            targetRect.left -
            demoRect.left +
            targetRect.width * (anchorX ?? 0.5) -
            TIP_OFFSET_X;
          const y =
            targetRect.top - demoRect.top + targetRect.height / 2 - TIP_OFFSET_Y;
          return { x: Math.round(x), y: Math.round(y) };
        }

        function buildCursorKeyframes(points) {
          const C = TIMELINE.cursor;
          const t = (p, scale) =>
            `translate(${p.x}px, ${p.y}px) scale(${scale ?? 1})`;
          return `@keyframes cursor-path {
        0%, 1% { opacity: 0; transform: ${t(points.idle)}; }
        ${pct(C.fadeIn)}, ${pct(C.fadeOut)} { opacity: 1; }
        ${pct(C.websiteFrom)} { transform: ${t(points.website)}; }
        ${pct(C.websiteFrom + 1)}, ${pct(C.websiteTo)} { transform: ${t(points.website)}; }
        ${pct(C.objectiveMove)} { transform: ${t(points.objective)}; }
        ${pct(C.objectiveClick)} { transform: ${t(points.objective, 0.82)}; }
        ${pct(C.optionClick)} { transform: ${t(points.option, 0.82)}; }
        ${pct(C.optionClick + 2)}, ${pct(C.optionHoldEnd)} { transform: ${t(points.option)}; }
        ${pct(C.createMove)} { transform: ${t(points.create)}; }
        ${pct(C.createClick)} { transform: ${t(points.create, 0.82)}; }
        ${pct(C.restFrom)}, ${pct(C.restTo)} { transform: ${t(points.rest)}; }
        100% { opacity: 0; transform: ${t(points.idle)}; }
      }`;
        }

        function measureCursorKeyframes() {
          if (state.measuring) return;
          state.measuring = true;

          const demo = document.getElementById('hero-demo');
          const input = document.querySelector('.demo__input');
          const select = document.querySelector('.demo__select');
          const option = document.querySelector('.demo__dropdown .is-selected');
          const create = document.querySelector('.demo-btn--create');
          const restTarget = document.querySelector('.serp-ad');
          const styleEl = document.getElementById('demo-keyframes');
          const charCount = document.querySelectorAll('.demo__char').length;
          if (!demo || !input || !select || !option || !create || !styleEl || charCount === 0) {
            state.measuring = false;
            return;
          }

          const demoRect = demo.getBoundingClientRect();
          const website = tipPoint(demoRect, input.getBoundingClientRect(), 0.28);
          const objective = tipPoint(demoRect, select.getBoundingClientRect(), 0.55);
          const optionPt = tipPoint(demoRect, option.getBoundingClientRect(), 0.5);
          const createPt = tipPoint(demoRect, create.getBoundingClientRect(), 0.5);
          const rest = tipPoint(
            demoRect,
            (restTarget || create).getBoundingClientRect(),
            0.5,
          );
          const idle = {
            x: Math.round(demoRect.width * 0.55),
            y: Math.round(demoRect.height * 0.08),
          };

          const cursorBlock = buildCursorKeyframes({
            idle,
            website,
            objective,
            option: optionPt,
            create: createPt,
            rest,
          });

          styleEl.textContent = buildDemoKeyframes(charCount) + '\n' + cursorBlock;
          state.measuring = false;
        }

        function injectKeyframes(charCount) {
          const styleEl = document.getElementById('demo-keyframes');
          if (!styleEl) return;
          styleEl.textContent = buildDemoKeyframes(charCount);
        }

        let measureTimer;
        function scheduleMeasureAtLoopStart() {
          window.clearTimeout(measureTimer);
          measureTimer = window.setTimeout(measureCursorKeyframes, 0);
        }

        function setPaused(paused, reason) {
          const demo = document.getElementById('hero-demo');
          const btn = document.getElementById('demo-pause');
          if (!demo || !btn) return;

          if (reason === 'auto') {
            state.autoPaused = paused;
          } else {
            state.paused = paused;
          }

          const effective = state.paused || state.autoPaused;
          demo.classList.toggle('demo--paused', effective);
          btn.setAttribute('aria-pressed', String(state.paused));
          btn.setAttribute('aria-label', state.paused ? 'Resume demo' : 'Pause demo');
          btn.classList.toggle('demo__pause--is-paused', state.paused);
        }

        function startAnimation() {
          const demo = document.getElementById('hero-demo');
          if (!demo || demo.classList.contains('demo--running')) return;

          demo.classList.remove('demo--poster');
          demo.classList.add('demo--running');
          applyRandomScenario();
          scheduleMeasureAtLoopStart();

          const loopEl = document.querySelector('.demo__input');
          loopEl?.addEventListener('animationiteration', () => {
            applyRandomScenario();
            scheduleMeasureAtLoopStart();
          });
        }

        function init() {
          injectKeyframes('harbor-plumbing.example'.length);
          measureCursorKeyframes();

          const demo = document.getElementById('hero-demo');
          const pauseBtn = document.getElementById('demo-pause');
          const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

          if (pauseBtn) {
            pauseBtn.addEventListener('click', () => {
              setPaused(!state.paused, 'user');
            });
          }

          if (demo && 'IntersectionObserver' in window) {
            const observer = new IntersectionObserver(
              (entries) => {
                const visible = entries.some((e) => e.isIntersecting);
                setPaused(!visible, 'auto');
              },
              { threshold: 0.15 },
            );
            observer.observe(demo);
          }

          document.addEventListener('visibilitychange', () => {
            setPaused(document.hidden, 'auto');
          });

          if (reducedMotion) {
            demo?.classList.add('demo--poster');
            return;
          }

          window.setTimeout(startAnimation, 600);
        }

        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(init);
        } else {
          init();
        }

        window.addEventListener('resize', () => {
          if (document.querySelector('.demo--running')) {
            scheduleMeasureAtLoopStart();
          }
        });
      })();
