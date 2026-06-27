const cover = document.querySelector("#cover");
const particleLayer = document.querySelector("#particles");
const gestureButton = document.querySelector("#gestureButton");
const modeText = document.querySelector("#modeText");
const camera = document.querySelector("#camera");
const pageDeck = document.querySelector("#pageDeck");
const portfolioPages = [...document.querySelectorAll(".portfolio-page")];
const projectRows = [...document.querySelectorAll(".project-row[data-target-page]")];
const pageIndicator = document.querySelector("#pageIndicator");
const gestureOrb = document.querySelector("#gestureOrb");

const svgNS = "http://www.w3.org/2000/svg";
const viewBox = { width: 1485, height: 1050 };
const branchIds = [
  "path-time",
  "path-perception",
  "path-systems",
  "path-relationships",
  "path-human",
  "path-possibilities",
];

const labelByRoute = {
  "path-time": "TIME",
  "path-perception": "PERCEPTION",
  "path-systems": "SYSTEMS",
  "path-relationships": "RELATIONSHIPS",
  "path-human": "HUMAN-AI",
  "path-possibilities": "POSSIBILITIES",
};

const pageCount = portfolioPages.length + 1;

const entryPath = document.querySelector("#path-entry");
const routePaths = new Map(branchIds.map((id) => [id, document.querySelector(`#${id}`)]));
const nodeLabels = [...document.querySelectorAll(".node-labels span")];
const endpoints = [...document.querySelectorAll(".endpoint")];
const particles = [];

let currentPage = 0;
let activeRoute = "path-systems";
let speedBoost = 1;
let pinchActive = false;
let gestureActive = false;
let handLandmarker = null;
let webcamStream = null;
let rafId = null;
let lastFrame = performance.now();
let lastVideoTime = -1;
let swipeSamples = [];
let lastSwipeAt = 0;
let openPalmActive = false;
let openPalmSince = 0;

function getInitialPage() {
  const pageParam = new URLSearchParams(window.location.search).get("page");
  const parsed = Number(pageParam);
  return Number.isFinite(parsed) ? clamp(Math.round(parsed), 0, pageCount - 1) : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function pickRouteFromY(y) {
  const normalized = clamp(y / viewBox.height, 0, 0.999);
  const index = clamp(Math.floor(normalized * branchIds.length), 0, branchIds.length - 1);
  return branchIds[index];
}

function setFocus(routeId, source = "pointer") {
  if (!routePaths.has(routeId)) return;
  activeRoute = routeId;

  for (const [id, path] of routePaths) {
    path.classList.toggle("focused", id === routeId);
    path.classList.toggle("dimmed", id !== routeId);
  }

  for (const label of nodeLabels) {
    const isFocused = label.textContent.trim() === labelByRoute[routeId];
    label.classList.toggle("focused", isFocused);
    label.classList.toggle("dimmed", !isFocused);
  }

  for (const endpoint of endpoints) {
    endpoint.classList.toggle("focused", endpoint.dataset.route === routeId);
  }

  const label = labelByRoute[routeId] ?? "branch";
  modeText.textContent = source === "gesture"
    ? `Pinch controls ${label}`
    : `Pointer controls ${label}`;
}

function setPage(index) {
  const next = (index + pageCount) % pageCount;
  currentPage = next;
  cover.dataset.page = String(currentPage);
  pageDeck.style.setProperty("--active-page", String(currentPage));
  for (const page of portfolioPages) {
    page.classList.toggle("active", Number(page.dataset.pageIndex) === currentPage);
  }
  pageIndicator.textContent = `${String(currentPage + 1).padStart(2, "0")} / ${String(pageCount).padStart(2, "0")}`;
}

function changePage(direction) {
  setPage(currentPage + direction);
}

function getCoverPoint(clientX, clientY) {
  const rect = cover.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / rect.width) * viewBox.width,
    y: ((clientY - rect.top) / rect.height) * viewBox.height,
  };
}

function setGestureOrb(normalizedX, normalizedY, pinchDistance, visible) {
  if (!gestureOrb) return;
  if (!visible) {
    gestureOrb.classList.remove("visible", "pinching");
    return;
  }

  const x = (1 - normalizedX) * cover.clientWidth;
  const y = normalizedY * cover.clientHeight;
  const closeness = clamp(1 - pinchDistance / 0.13, 0, 1);
  const scale = 1.18 - closeness * 0.72;
  const opacity = 0.24 + closeness * 0.5;

  gestureOrb.style.setProperty("--orb-opacity", opacity.toFixed(3));
  gestureOrb.style.transform = `translate3d(${x}px, ${y}px, 0) translate3d(-50%, -50%, 0) scale(${scale.toFixed(3)})`;
  gestureOrb.classList.add("visible");
  gestureOrb.classList.toggle("pinching", closeness > 0.58);
}

function makeParticle(index) {
  const circle = document.createElementNS(svgNS, "circle");
  circle.classList.add("particle");
  if (index % 4 === 0) circle.classList.add("ghost");
  circle.setAttribute("r", index % 4 === 0 ? "4.2" : "3.3");
  particleLayer.append(circle);

  return {
    node: circle,
    routeId: branchIds[index % branchIds.length],
    progress: Math.random(),
    speed: 0.06 + Math.random() * 0.055,
    delay: Math.random() * 0.45,
    reset(forceActive = false) {
      this.progress = 0;
      this.speed = 0.055 + Math.random() * 0.075;
      this.delay = Math.random() * 0.25;
      const preferActive = forceActive || Math.random() < 0.58;
      this.routeId = preferActive ? activeRoute : branchIds[Math.floor(Math.random() * branchIds.length)];
      this.node.classList.toggle("ghost", Math.random() < 0.28);
      this.node.setAttribute("r", this.node.classList.contains("ghost") ? "4.2" : "3.1");
    },
  };
}

function seedParticles() {
  for (let i = 0; i < 34; i += 1) {
    particles.push(makeParticle(i));
  }
}

function particleOpacity(progress, isFocused) {
  const fadeIn = clamp(progress / 0.12, 0, 1);
  const fadeOut = clamp((1 - progress) / 0.18, 0, 1);
  return Math.min(fadeIn, fadeOut) * (isFocused ? 0.96 : 0.34);
}

function updateParticles(now) {
  const dt = Math.min(now - lastFrame, 48);
  lastFrame = now;
  const entryPortion = 0.26;
  const entryLength = entryPath.getTotalLength();

  for (const particle of particles) {
    const isFocused = particle.routeId === activeRoute;
    const localBoost = isFocused ? speedBoost : 0.62;
    particle.progress += (dt / 1000) * particle.speed * localBoost;

    if (particle.progress > 1 + particle.delay) {
      particle.reset(pinchActive);
    }

    const p = clamp(particle.progress - particle.delay, 0, 1);
    const route = routePaths.get(particle.routeId) ?? routePaths.get(activeRoute);
    const routeLength = route.getTotalLength();
    let point;

    if (p < entryPortion) {
      point = entryPath.getPointAtLength((p / entryPortion) * entryLength);
    } else {
      const branchT = (p - entryPortion) / (1 - entryPortion);
      point = route.getPointAtLength(branchT * routeLength);
    }

    particle.node.setAttribute("cx", point.x.toFixed(2));
    particle.node.setAttribute("cy", point.y.toFixed(2));
    particle.node.style.opacity = particleOpacity(p, isFocused).toFixed(3);
  }
}

function frame(now) {
  updateParticles(now);
  if (gestureActive && handLandmarker && camera.readyState >= 2) {
    detectHands(now);
  }
  rafId = requestAnimationFrame(frame);
}

function startLoop() {
  if (rafId) return;
  lastFrame = performance.now();
  rafId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (!rafId) return;
  cancelAnimationFrame(rafId);
  rafId = null;
}

function handlePointerMove(event) {
  if (gestureActive) return;
  const point = getCoverPoint(event.clientX, event.clientY);
  setFocus(pickRouteFromY(point.y), "pointer");
  speedBoost = 0.9 + clamp(point.x / viewBox.width, 0, 1) * 0.7;
}

function handleWheel(event) {
  if (Math.abs(event.deltaY) < 80) return;
  event.preventDefault();
  const now = performance.now();
  if (now - lastSwipeAt < 900) return;
  lastSwipeAt = now;
  changePage(event.deltaY > 0 ? 1 : -1);
}

let touchStartY = 0;
function handleTouchStart(event) {
  touchStartY = event.touches[0]?.clientY ?? 0;
}

function handleTouchMove(event) {
  if (!event.touches[0]) return;
  const point = getCoverPoint(event.touches[0].clientX, event.touches[0].clientY);
  setFocus(pickRouteFromY(point.y), "pointer");
}

function handleTouchEnd(event) {
  const endY = event.changedTouches[0]?.clientY ?? touchStartY;
  const delta = endY - touchStartY;
  if (Math.abs(delta) > 88) {
    changePage(delta < 0 ? 1 : -1);
  }
}

function landmarkDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(dx, dy, dz);
}

function landmarkDistance2D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function palmCenter(landmarks) {
  const ids = [0, 5, 9, 13, 17];
  const point = ids.reduce(
    (acc, id) => {
      acc.x += landmarks[id].x;
      acc.y += landmarks[id].y;
      return acc;
    },
    { x: 0, y: 0 },
  );
  return { x: point.x / ids.length, y: point.y / ids.length };
}

function getHandPose(landmarks) {
  const wrist = landmarks[0];
  const palm = palmCenter(landmarks);
  const palmSize = Math.max(landmarkDistance2D(wrist, landmarks[9]), 0.08);

  const extended = (tip, pip) =>
    landmarkDistance2D(landmarks[tip], wrist) >
    landmarkDistance2D(landmarks[pip], wrist) + palmSize * 0.18;

  const thumbOpen =
    landmarkDistance2D(landmarks[4], landmarks[9]) > palmSize * 0.86 &&
    landmarkDistance2D(landmarks[4], palm) > palmSize * 0.76;

  const fingers = {
    thumb: thumbOpen,
    index: extended(8, 6),
    middle: extended(12, 10),
    ring: extended(16, 14),
    pinky: extended(20, 18),
  };
  const openCount = Object.values(fingers).filter(Boolean).length;

  return {
    fingers,
    openCount,
    isOpenPalm: openCount === 5,
    palm,
  };
}

function resetSwipeTracking() {
  swipeSamples = [];
  openPalmActive = false;
  openPalmSince = 0;
}

function detectSwipe(palm, isOpenPalm) {
  const now = performance.now();
  if (!isOpenPalm || pinchActive) {
    resetSwipeTracking();
    return;
  }

  if (!openPalmActive) {
    openPalmActive = true;
    openPalmSince = now;
    swipeSamples = [{ t: now, x: palm.x, y: palm.y }];
    return;
  }

  swipeSamples.push({ t: now, x: palm.x, y: palm.y });
  swipeSamples = swipeSamples.filter((sample) => now - sample.t < 980);
  if (now - openPalmSince < 260 || swipeSamples.length < 6 || now - lastSwipeAt < 1450) return;

  const first = swipeSamples[0];
  const last = swipeSamples[swipeSamples.length - 1];
  const deltaY = last.y - first.y;
  const deltaX = last.x - first.x;
  const duration = last.t - first.t;
  if (duration < 360 || duration > 1040) return;
  if (Math.abs(deltaY) < 0.3 || Math.abs(deltaX) > 0.18) return;

  lastSwipeAt = now;
  resetSwipeTracking();
  changePage(deltaY < 0 ? 1 : -1);
}

function handleLandmarks(landmarks) {
  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const pinchDistance = landmarkDistance(thumbTip, indexTip);
  pinchActive = pinchDistance < 0.055;
  const handPose = getHandPose(landmarks);
  const pinchCenter = {
    x: (thumbTip.x + indexTip.x) / 2,
    y: (thumbTip.y + indexTip.y) / 2,
  };
  setGestureOrb(pinchCenter.x, pinchCenter.y, pinchDistance, true);

  const mirroredX = 1 - indexTip.x;
  const mappedY = indexTip.y * viewBox.height;
  const mappedX = mirroredX * viewBox.width;

  if (pinchActive) {
    setFocus(pickRouteFromY(mappedY), "gesture");
    speedBoost = 1.95 + clamp(mappedX / viewBox.width, 0, 1) * 1.15;
    cover.classList.add("pinching");
  } else {
    speedBoost = 1;
    cover.classList.remove("pinching");
    if (handPose.isOpenPalm) {
      modeText.textContent = "Open palm swipe turns pages";
    } else {
      modeText.textContent = "Pinch a branch / open palm swipe";
    }
  }

  cover.classList.toggle("open-palm", handPose.isOpenPalm);
  detectSwipe(handPose.palm, handPose.isOpenPalm);
}

async function setupGesture() {
  if (gestureActive) return;
  gestureButton.disabled = true;
  modeText.textContent = "Requesting camera permission";

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera API unavailable. Use Chrome/Edge on localhost or HTTPS.");
    }

    webcamStream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        facingMode: "user",
      },
      audio: false,
    });
    camera.srcObject = webcamStream;
    await camera.play();
    document.body.classList.add("gesture-active");
    modeText.textContent = "Camera ready, loading tracker";

    const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18");
    const filesetResolver = await vision.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm",
    );
    const modelAssetPath =
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
    try {
      handLandmarker = await vision.HandLandmarker.createFromOptions(filesetResolver, {
        baseOptions: { modelAssetPath, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 1,
      });
    } catch {
      handLandmarker = await vision.HandLandmarker.createFromOptions(filesetResolver, {
        baseOptions: { modelAssetPath, delegate: "CPU" },
        runningMode: "VIDEO",
        numHands: 1,
      });
    }

    gestureActive = true;
    gestureButton.textContent = "Gesture enabled";
    modeText.textContent = "Pinch a branch / swipe to page";
  } catch (error) {
    gestureButton.disabled = false;
    gestureButton.textContent = "Retry gesture";
    modeText.textContent = error.message?.includes("Permission")
      ? "Camera permission denied"
      : "Gesture setup failed, pointer mode active";
    console.warn(error);
  }
}

function detectHands(now) {
  if (camera.currentTime === lastVideoTime) return;
  lastVideoTime = camera.currentTime;
  const result = handLandmarker.detectForVideo(camera, now);
  if (!result.landmarks?.[0]) {
    pinchActive = false;
    speedBoost = 1;
    resetSwipeTracking();
    cover.classList.remove("open-palm");
    setGestureOrb(0, 0, 1, false);
    return;
  }
  handleLandmarks(result.landmarks[0]);
}

function bindEvents() {
  cover.addEventListener("pointermove", handlePointerMove);
  cover.addEventListener("wheel", handleWheel, { passive: false });
  cover.addEventListener("touchstart", handleTouchStart, { passive: true });
  cover.addEventListener("touchmove", handleTouchMove, { passive: true });
  cover.addEventListener("touchend", handleTouchEnd);
  gestureButton.addEventListener("click", setupGesture);
  for (const row of projectRows) {
    row.addEventListener("click", () => {
      const targetPage = Number(row.dataset.targetPage);
      if (Number.isFinite(targetPage)) setPage(targetPage);
    });
  }

  window.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "PageDown") changePage(1);
    if (event.key === "ArrowUp" || event.key === "PageUp") changePage(-1);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopLoop();
    else startLoop();
  });
}

seedParticles();
setFocus(activeRoute);
const initialPage = getInitialPage();
if (initialPage !== 0) cover.classList.add("no-page-transition");
setPage(initialPage);
requestAnimationFrame(() => {
  cover.classList.remove("no-page-transition");
});
bindEvents();
startLoop();
