const socket = io();

const epochEl = document.getElementById("epoch");
const survivalEl = document.getElementById("survival");
const guardiansEl = document.getElementById("guardians");
const waxLevelEl = document.getElementById("wax-level");
const addWaxBtn = document.getElementById("add-wax-btn");
const hintEl = document.getElementById("hint");
const darkAgePanelEl = document.getElementById("dark-age-panel");
const countdownEl = document.getElementById("countdown");
const flameEl = document.getElementById("flame");
const nicknameEl = document.getElementById("nickname");

let cooldownTimer = null;

function setHint(text) {
  hintEl.textContent = text;
}

function formatHms(ms) {
  const safe = Math.max(0, ms);
  const sec = Math.floor(safe / 1000);
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function setCooldown(ms) {
  if (cooldownTimer) {
    window.clearInterval(cooldownTimer);
    cooldownTimer = null;
  }

  let remain = Math.max(0, ms);
  addWaxBtn.disabled = true;
  addWaxBtn.textContent = `冷却中 ${Math.ceil(remain / 1000)}s`;

  cooldownTimer = window.setInterval(() => {
    remain -= 1000;
    if (remain <= 0) {
      window.clearInterval(cooldownTimer);
      cooldownTimer = null;
      addWaxBtn.disabled = false;
      addWaxBtn.textContent = "添蜡";
      setHint("冷却结束，可以继续护火。");
      return;
    }
    addWaxBtn.textContent = `冷却中 ${Math.ceil(remain / 1000)}s`;
  }, 1000);
}

function applySnapshot(snapshot) {
  const height = Number(snapshot.height || 0);
  epochEl.textContent = `这是第 ${snapshot.generation} 届火种`;
  survivalEl.textContent = `已延续 ${snapshot.survivalText}`;
  guardiansEl.textContent = `护火者：${snapshot.guardians}`;
  waxLevelEl.textContent = `${height.toFixed(2)}%`;

  const normalized = Math.max(0, Math.min(1, height / 100));
  const flameScale = 0.5 + normalized * 0.6;
  const flickerDuration = (1.6 - normalized * 0.7).toFixed(2);
  flameEl.style.setProperty("--flame-scale", flameScale.toFixed(3));
  flameEl.style.setProperty("--flicker-duration", `${flickerDuration}s`);
  flameEl.style.opacity = snapshot.isDarkAge ? "0" : "1";

  if (height < 10 && !snapshot.isDarkAge) {
    addWaxBtn.style.background = "var(--danger)";
    addWaxBtn.style.boxShadow = "0 4px 14px rgb(243 75 75 / 38%)";
    setHint("警告：火种濒临熄灭，点击可立即添蜡。");
  } else {
    addWaxBtn.style.background = "var(--accent)";
    addWaxBtn.style.boxShadow = "0 4px 14px rgb(245 197 106 / 35%)";
  }

  if (snapshot.isDarkAge) {
    darkAgePanelEl.classList.remove("hidden");
    addWaxBtn.disabled = true;
    addWaxBtn.textContent = "黑暗时代";
    countdownEl.textContent = snapshot.darkAgeCountdownText || formatHms(snapshot.darkAgeCountdownMs || 0);
    setHint("火种已熄灭，等待文明重启。");
  } else {
    darkAgePanelEl.classList.add("hidden");
    if (!cooldownTimer) {
      addWaxBtn.disabled = false;
      addWaxBtn.textContent = "添蜡";
    }
  }
}

async function fetchState() {
  const res = await fetch("/api/state");
  if (!res.ok) {
    throw new Error("无法获取状态");
  }
  const data = await res.json();
  applySnapshot(data);
}

async function addWax() {
  addWaxBtn.disabled = true;
  setHint("请求发送中...");
  try {
    const nickname = nicknameEl.value.trim();
    const res = await fetch("/api/add-wax", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ nickname }),
    });
    const data = await res.json();

    if (!res.ok) {
      if (data.reason === "RATE_LIMIT") {
        setCooldown(data.retryAfterMs || 1000);
        setHint("你点击得太快了，稍后再试。");
      } else if (data.reason === "DARK_AGE") {
        setHint("当前是黑暗时代，无法添蜡。");
        applySnapshot(data.snapshot);
      } else {
        setHint("服务器拒绝了本次操作。");
      }
      return;
    }

    setHint(`添蜡成功，本次贡献 +${data.gain.toFixed(2)}%。`);
    applySnapshot(data.snapshot);
  } catch (_err) {
    setHint("网络异常，请稍后重试。");
    addWaxBtn.disabled = false;
    addWaxBtn.textContent = "添蜡";
  }
}

socket.on("sync_state", (snapshot) => {
  applySnapshot(snapshot);
});

addWaxBtn.addEventListener("click", () => {
  addWax();
});

fetchState().catch(() => {
  setHint("初始化失败，请刷新页面。");
});
