"use strict";

const byId = id => document.getElementById(id);
const stage = byId("live");
const error = byId("error");
const controls = byId("controls");
const amount = byId("amount");
const prize = byId("prize");
const reveal = byId("reveal");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Reject the incomplete tail of the 32-bit range so every index is equally likely.
function randomIndex(size) {
  const limit = Math.floor(2 ** 32 / size) * size;
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);
  return sample[0] % size;
}

function winnerName(name) {
  const winner = document.createElement("strong");
  winner.textContent = name;
  if (name.length > 5) winner.classList.add("long-name");
  return winner;
}

function celebrate() {
  const layer = byId("confetti");
  layer.replaceChildren();
  for (let i = 0; i < 64; i++) {
    const flake = document.createElement("i");
    layer.append(flake);
    const x = Math.random() * layer.clientWidth;
    const drift = 130 * (Math.random() - .5);
    const fall = flake.animate([
      { transform: `translate(${x}px, -20px)`, opacity: 1 },
      { opacity: .85, offset: .65 },
      { transform: `translate(${x + drift}px, ${layer.clientHeight}px) rotate(540deg) rotateY(400deg)`, opacity: 0 }
    ], { duration: 1400 + Math.random() * 1100, delay: Math.random() * 400 });
    fall.onfinish = () => flake.remove();
  }
}

// Public draws use decorative masked labels, never the actual participant list.
const maskedLabels = Array.from(
  "林杨周孙赵陈吴许刘李秦王何郭宋陆钱高沈朱蒋郑唐马程张冯冉徐胡邓武杜梅罗白池席卢卫薛乔段范梁叶谢袁江苏易夏雷韩康颜田顾贺陶齐季黄傅曹方曾吕万严萧尹邱常倪潘肖姚",
  surname => surname + "••"
);

function floatingNames(faces) {
  const field = document.createElement("div");
  field.className = "name-stream";
  field.setAttribute("aria-hidden", "true");
  byId("result").prepend(field);
  const resize = new ResizeObserver(() => {
    const width = field.clientWidth;
    const height = field.clientHeight;
    if (!width || !height) return;
    const rows = Math.min(faces.length, 8, Math.max(4, Math.floor(height / (width < 640 ? 35 : 50))));
    const pitch = height / rows;
    const size = Math.min(62, pitch);
    const fragment = document.createDocumentFragment();
    let remaining = faces.length;
    let index = 0;
    for (let row = 0; row < rows; row++) {
      const depth = [.82, .61, 1, .72, .92, .66, .85, .74][row];
      const font = size * depth * .74;
      // Extend the track offscreen so even the last labels enter on small displays.
      const count = Math.ceil(remaining / (rows - row));
      const span = Math.max(width + 4 * font, count * 4.2 * font);
      const duration = span / (size * (1.75 + 3 * depth)) * 1000;
      const phase = Math.random();
      for (let col = 0; col < count; col++) {
        const label = document.createElement("span");
        label.textContent = faces[index++];
        label.style.top = `${(row + .5) * pitch}px`;
        label.style.fontSize = `${Math.round(font * (.8 + .2 * Math.random()))}px`;
        label.style.opacity = .22 + depth * .73;
        label.style.animationDelay = `${-Math.random() * 4}s`;
        label.animate([
          { transform: `translate(${span - 2 * font}px, -50%) translateX(-50%)` },
          { transform: `translate(${-2 * font}px, -50%) translateX(-50%)` }
        ], { duration, iterations: Infinity, delay: -(col + phase) * duration / count });
        fragment.append(label);
      }
      remaining -= count;
    }
    field.replaceChildren(fragment);
  });
  resize.observe(field);
  return () => {
    resize.disconnect();
    field.remove();
  };
}

// The round is already saved. Revealing it only controls the pacing.
function playDraw(title, winners, finish, faces = maskedLabels) {
  stage.scrollIntoView({ behavior: "instant" });
  if (reducedMotion.matches) return finish();
  byId("headline").textContent = title;
  byId("counts").textContent = `正在抽取　·　本轮 ${winners.length} 人`;
  byId("result").setAttribute("aria-busy", "true");
  byId("records").inert = true;
  byId("start").hidden = amount.disabled = prize.disabled = true;
  reveal.hidden = false;
  reveal.focus({ preventScroll: true });
  byId("winners").replaceChildren();
  const clearNames = floatingNames(faces);
  const timers = [];
  function complete() {
    reducedMotion.removeEventListener("change", complete);
    timers.forEach(clearTimeout);
    clearNames();
    stage.classList.remove("revealing");
    reveal.hidden = true;
    reveal.onclick = null;
    reveal.textContent = "揭晓中奖人";
    reveal.disabled = byId("start").hidden = amount.disabled = prize.disabled = false;
    byId("records").inert = false;
    finish();
    byId("result").removeAttribute("aria-busy");
    if (!reducedMotion.matches) celebrate();
  }
  reducedMotion.addEventListener("change", complete);
  reveal.onclick = () => {
    reveal.disabled = true;
    reveal.textContent = "正在揭晓";
    byId("counts").textContent = `正在揭晓　·　本轮 ${winners.length} 人`;
    stage.classList.add("revealing");
    const slots = winners.map(() => {
      const slot = winnerName("");
      slot.className = "pending";
      return slot;
    });
    byId("winners").replaceChildren(...slots);
    const interval = Math.min(600, 3400 / winners.length);
    slots.forEach((slot, i) => {
      timers.push(setTimeout(() => {
        const name = winnerName(winners[i]);
        name.classList.add("landed");
        slot.replaceWith(name);
      }, 700 + i * interval));
    });
    timers.push(setTimeout(complete, 1260 + (slots.length - 1) * interval));
  };
}

const fullscreen = byId("fullscreen");
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.requestFullscreen();
  } catch {
    error.textContent = "浏览器无法切换全屏，仍可在当前页面抽奖。";
  }
};
document.addEventListener("fullscreenchange", () => {
  const on = !!document.fullscreenElement;
  fullscreen.title = on ? "退出全屏" : "全屏展示";
  fullscreen.setAttribute("aria-label", fullscreen.title);
  fullscreen.querySelector("img").src = `./assets/icons/${on ? "Minimize" : "Maximize"}-white.svg`;
});
