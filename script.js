/* =================================================================
   THE NOCTURNE ATHENAEUM
   A 3D Library Management System built with Three.js (r128, classic
   non-module build — runs straight off the filesystem, no bundler).

   Sections in this file:
     1.  Config & global state
     2.  Tiny utilities (hash, PRNG, color, escaping)
     3.  Storage (localStorage persistence) + seed data
     4.  Tween engine (generic, frame-rate independent)
     5.  Three.js scene / lights / room / shelves / desk
     6.  Book texture + mesh factory
     7.  Layout engine (assigns books to shelf/desk slots)
     8.  Raycasting: hover + click
     9.  UI rendering (catalog list, desk list, stats, modal, toasts)
     10. CRUD actions (add / remove / borrow / return)
     11. Event wiring
     12. Animate loop + boot
   ================================================================= */

(function () {
  "use strict";

  /* ============================================================
     1. CONFIG & GLOBAL STATE
     ============================================================ */

  const STORAGE_KEY = "nocturne_athenaeum_books_v1";

  const CATEGORY_ABBR = {
    Fiction: "FIC",
    "Science Fiction": "SF",
    Fantasy: "FAN",
    Mystery: "MYS",
    History: "HIS",
    Science: "SCI",
    Biography: "BIO",
    Poetry: "POE",
  };

  const CATEGORY_COLOR = {
    Fiction: "#5eead4",
    "Science Fiction": "#7aa2f7",
    Fantasy: "#7fd88a",
    Mystery: "#b56576",
    History: "#eab06a",
    Science: "#6ec6e0",
    Biography: "#a8a4d6",
    Poetry: "#e08fae",
  };

  // Runtime state (kept in one place for clarity)
  const state = {
    books: [],              // the data model, persisted to localStorage
    bookMeshes: new Map(),  // bookId -> THREE.Mesh
    hoveredId: null,
    selectedId: null,
    activeTab: "catalog",
    searchTerm: "",
    categoryFilterValue: "",
    statusFilterValue: "",
  };

  // Three.js globals
  let scene, camera, renderer, controls, clock, raycaster, pointer;
  let bookGroup, particleSystem;
  let shelfSlots = [];   // flat array of slot descriptors on the shelves
  let deskSlots = [];    // flat array of slot descriptors on the front desk
  const lamps = [];      // point lights that flicker gently
  const tweens = [];     // active generic tweens

  /* ============================================================
     2. TINY UTILITIES
     ============================================================ */

  function hashString(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
    }
    return h >>> 0;
  }

  // Deterministic PRNG so each book always gets the same "random" size/shade
  function mulberry32(seed) {
    let a = seed;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shadeColor(hex, percent) {
    const c = new THREE.Color(hex);
    if (percent >= 0) {
      c.lerp(new THREE.Color(0xffffff), percent / 100);
    } else {
      c.lerp(new THREE.Color(0x000000), -percent / 100);
    }
    return c;
  }

  function luminance(hex) {
    const c = new THREE.Color(hex);
    return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = String(str ?? "");
    return div.innerHTML;
  }

  function generateId() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "bk_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutBack(t) {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  function formatDate(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function fakeIsbn(seed) {
    const rng = mulberry32(seed);
    let digits = "978";
    for (let i = 0; i < 9; i++) digits += Math.floor(rng() * 10);
    return `${digits.slice(0, 3)}-${digits.slice(3, 4)}-${digits.slice(4, 7)}-${digits.slice(7, 10)}-${digits.slice(10, 11) || Math.floor(rng() * 10)}`;
  }

  /* ============================================================
     3. STORAGE + SEED DATA
     ============================================================ */

  function saveBooks() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.books));
    } catch (e) {
      console.warn("Could not save to localStorage:", e);
      showToast("Could not save changes locally (storage unavailable).", "danger");
    }
  }

  function loadBooks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
      return null;
    } catch (e) {
      console.warn("Could not parse stored library data:", e);
      return null;
    }
  }

  function seedColor(category, id) {
    const base = CATEGORY_COLOR[category] || "#5eead4";
    const rng = mulberry32(hashString(id));
    const variance = (rng() - 0.5) * 18;
    return "#" + shadeColor(base, variance).getHexString();
  }

  function buildSeedBooks() {
    const raw = [
      ["Dune", "Frank Herbert", "Science Fiction"],
      ["Frankenstein", "Mary Shelley", "Fiction"],
      ["The Hobbit", "J.R.R. Tolkien", "Fantasy"],
      ["A Brief History of Time", "Stephen Hawking", "Science"],
      ["Sapiens", "Yuval Noah Harari", "History"],
      ["Pride and Prejudice", "Jane Austen", "Fiction"],
      ["The Name of the Wind", "Patrick Rothfuss", "Fantasy"],
      ["Cosmos", "Carl Sagan", "Science"],
      ["The Silent Patient", "Alex Michaelides", "Mystery"],
      ["Long Walk to Freedom", "Nelson Mandela", "Biography"],
      ["Leaves of Grass", "Walt Whitman", "Poetry"],
      ["Neuromancer", "William Gibson", "Science Fiction"],
      ["The Guns of August", "Barbara Tuchman", "History"],
      ["And Then There Were None", "Agatha Christie", "Mystery"],
      ["Steve Jobs", "Walter Isaacson", "Biography"],
      ["The Odyssey", "Homer", "Poetry"],
      ["Foundation", "Isaac Asimov", "Science Fiction"],
      ["Mistborn: The Final Empire", "Brandon Sanderson", "Fantasy"],
      ["The Selfish Gene", "Richard Dawkins", "Science"],
      ["Crime and Punishment", "Fyodor Dostoevsky", "Fiction"],
      ["The Diary of a Young Girl", "Anne Frank", "Biography"],
      ["Twenty Thousand Leagues Under the Sea", "Jules Verne", "Science Fiction"],
      ["Brave New World", "Aldous Huxley", "Science Fiction"],
      ["The Catcher in the Rye", "J.D. Salinger", "Fiction"],
      ["Educated", "Tara Westover", "Biography"],
      ["The Art of War", "Sun Tzu", "History"],
      ["Gone Girl", "Gillian Flynn", "Mystery"],
      ["The Way of Kings", "Brandon Sanderson", "Fantasy"],
      ["Astrophysics for People in a Hurry", "Neil deGrasse Tyson", "Science"],
      ["Shakespeare's Sonnets", "William Shakespeare", "Poetry"],
      ["Born a Crime", "Trevor Noah", "Biography"],
      ["The Martian", "Andy Weir", "Science Fiction"],
    ];

    return raw.map(([title, author, category], i) => {
      const id = generateId();
      return {
        id,
        title,
        author,
        category,
        isbn: fakeIsbn(hashString(title + author)),
        color: seedColor(category, id),
        status: "available",
        shelfOrder: i,
        addedAt: Date.now() - (raw.length - i) * 86400000,
      };
    });
  }

  /* ============================================================
     4. TWEEN ENGINE (generic, used for scale-pops, camera flights,
        the loading bar, and animated stat counters)
     ============================================================ */

  function addTween({ duration = 500, easing = easeInOutCubic, onUpdate, onComplete }) {
    tweens.push({ start: performance.now(), duration, easing, onUpdate, onComplete });
  }

  function updateTweens(now) {
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i];
      const t = Math.min(1, (now - tw.start) / tw.duration);
      const e = tw.easing(t);
      if (tw.onUpdate) tw.onUpdate(e, t);
      if (t >= 1) {
        if (tw.onComplete) tw.onComplete();
        tweens.splice(i, 1);
      }
    }
  }

  /* ============================================================
     5. THREE.JS SCENE SETUP
     ============================================================ */

  function initScene() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05070b);
    scene.fog = new THREE.FogExp2(0x05070b, 0.022);

    camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 200);
    camera.position.set(2, 16, 26);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    document.getElementById("scene-container").appendChild(renderer.domElement);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 22;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.target.set(0, 3.2, -2);
    controls.update();

    clock = new THREE.Clock();
    raycaster = new THREE.Raycaster();
    pointer = new THREE.Vector2(-10, -10);

    bookGroup = new THREE.Group();
    scene.add(bookGroup);

    initLights();
    buildRoom();
    buildAllShelves();
    buildDesk();
    buildParticles();

    window.addEventListener("resize", onResize);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);

    // Gentle cinematic intro: start far / high, glide down into resting view
    const startPos = camera.position.clone();
    const endPos = new THREE.Vector3(7.5, 5.4, 11.5);
    addTween({
      duration: 2400,
      easing: easeInOutCubic,
      onUpdate: (e) => camera.position.lerpVectors(startPos, endPos, e),
    });
  }

  function initLights() {
    const ambient = new THREE.AmbientLight(0x2c3c58, 0.85);
    scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0x3d5478, 0x14110c, 0.7);
    scene.add(hemi);

    // Cool "moonlight" key light, soft shadows
    const moon = new THREE.DirectionalLight(0xc9ddf2, 0.85);
    moon.position.set(-8, 14, 6);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.camera.near = 1;
    moon.shadow.camera.far = 50;
    moon.shadow.camera.left = -20;
    moon.shadow.camera.right = 20;
    moon.shadow.camera.top = 20;
    moon.shadow.camera.bottom = -20;
    moon.shadow.camera.updateProjectionMatrix();
    moon.shadow.bias = -0.0015;
    scene.add(moon);

    // Warm reading lamps scattered around the room, including a couple over
    // the main floor/aisle so the space reads clearly from the default view
    // (flicker animation is applied in the main animate loop)
    const lampSpots = [
      [-7, 3.6, -6],
      [7, 3.6, -6],
      [0, 3.2, 7],
      [-13, 3.6, -1],
      [13, 3.6, -1],
      [-3.5, 4.2, 3],
      [3.5, 4.2, 3],
    ];
    lampSpots.forEach((p) => {
      const lamp = new THREE.PointLight(0xeab06a, 1.5, 16, 2);
      lamp.position.set(p[0], p[1], p[2]);
      scene.add(lamp);
      lamps.push({ light: lamp, base: 1.5, phase: Math.random() * Math.PI * 2 });
    });
  }

  // Procedural plank-style texture for the floor (no external image assets needed)
  function makeFloorTexture() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#3a2a1b";
    ctx.fillRect(0, 0, c.width, c.height);
    const plankH = 64;
    for (let y = 0; y < c.height; y += plankH) {
      const offset = (y / plankH) % 2 === 0 ? 0 : 90;
      ctx.strokeStyle = "rgba(0,0,0,0.4)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(c.width, y);
      ctx.stroke();
      for (let x = offset; x < c.width; x += 170) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + plankH);
        ctx.stroke();
      }
      // subtle grain variance per plank
      for (let x = offset; x < c.width; x += 170) {
        const shade = 28 + Math.random() * 20;
        ctx.fillStyle = `rgba(${shade + 50},${shade + 30},${shade + 14},0.22)`;
        ctx.fillRect(x, y, 170, plankH);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 4);
    return tex;
  }

  function makeWallTexture(tint = "#0c1018") {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext("2d");
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "rgba(255,255,255,0.025)";
    ctx.lineWidth = 1;
    for (let i = 0; i < c.width; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, c.height);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 2);
    return tex;
  }

  function makeWindowTexture() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 384;
    const ctx = c.getContext("2d");
    const grad = ctx.createLinearGradient(0, 0, 0, c.height);
    grad.addColorStop(0, "#1b2a44");
    grad.addColorStop(0.55, "#0f1830");
    grad.addColorStop(1, "#070b16");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, c.width, c.height);
    // moon
    ctx.beginPath();
    ctx.arc(190, 80, 26, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(230,238,250,0.9)";
    ctx.shadowColor = "rgba(180,210,255,0.8)";
    ctx.shadowBlur = 40;
    ctx.fill();
    ctx.shadowBlur = 0;
    // stars
    for (let i = 0; i < 60; i++) {
      const x = Math.random() * c.width;
      const y = Math.random() * c.height * 0.7;
      const r = Math.random() * 1.4;
      ctx.fillStyle = `rgba(255,255,255,${0.3 + Math.random() * 0.6})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return new THREE.CanvasTexture(c);
  }

  function buildRoom() {
    const ROOM_W = 34, ROOM_D = 24, ROOM_H = 10;

    // Floor
    const floorTex = makeFloorTexture();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_W, ROOM_D),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.88, metalness: 0.04 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Ceiling (dark, faintly visible, helps the room feel enclosed)
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_W, ROOM_D),
      new THREE.MeshStandardMaterial({ color: 0x070910, roughness: 1 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = ROOM_H;
    scene.add(ceiling);

    // Recessed ceiling glow strips
    for (let i = -1; i <= 1; i++) {
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(10, 0.4),
        new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x9fd8ff, emissiveIntensity: 0.9 })
      );
      strip.rotation.x = Math.PI / 2;
      strip.position.set(i * 9, ROOM_H - 0.05, -2);
      scene.add(strip);
    }

    // Back wall with three glowing "windows"
    const backWallTex = makeWallTexture("#0b0f17");
    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_W, ROOM_H),
      new THREE.MeshStandardMaterial({ map: backWallTex, roughness: 0.95 })
    );
    backWall.position.set(0, ROOM_H / 2, -ROOM_D / 2);
    backWall.receiveShadow = true;
    scene.add(backWall);

    const windowTex = makeWindowTexture();
    [-11, 0, 11].forEach((x) => {
      const win = new THREE.Mesh(
        new THREE.PlaneGeometry(3.2, 5.2),
        new THREE.MeshBasicMaterial({ map: windowTex })
      );
      win.position.set(x, 6.4, -ROOM_D / 2 + 0.09);
      scene.add(win);

      // thin glowing frame, kept fully behind the window pane so it reads as a
      // border instead of overlapping and hiding the glass (the box's own
      // depth must not reach past the pane's z, or it will occlude it)
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(3.5, 5.5, 0.05),
        new THREE.MeshStandardMaterial({ color: 0x5eead4, emissive: 0x5eead4, emissiveIntensity: 0.6 })
      );
      frame.position.set(x, 6.4, -ROOM_D / 2 + 0.04);
      scene.add(frame);
    });

    // Side walls
    const sideTex = makeWallTexture("#0c1018");
    const leftWall = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_D, ROOM_H),
      new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.95 })
    );
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-ROOM_W / 2, ROOM_H / 2, 0);
    leftWall.receiveShadow = true;
    scene.add(leftWall);

    const rightWall = leftWall.clone();
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(ROOM_W / 2, ROOM_H / 2, 0);
    scene.add(rightWall);

    // Floor-level neon kick strips (the "after hours" glow)
    const stripMat = new THREE.MeshStandardMaterial({ color: 0x5eead4, emissive: 0x5eead4, emissiveIntensity: 1.2 });
    const backStrip = new THREE.Mesh(new THREE.BoxGeometry(ROOM_W, 0.06, 0.06), stripMat);
    backStrip.position.set(0, 0.03, -ROOM_D / 2 + 0.08);
    scene.add(backStrip);
    const leftStrip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, ROOM_D), stripMat);
    leftStrip.position.set(-ROOM_W / 2 + 0.08, 0.03, 0);
    scene.add(leftStrip);
    const rightStrip = leftStrip.clone();
    rightStrip.position.set(ROOM_W / 2 - 0.08, 0.03, 0);
    scene.add(rightStrip);
  }

  /* ---- Bookshelf construction & slot computation ---- */

  function buildShelfUnit(cfg) {
    const group = new THREE.Group();
    group.position.set(cfg.position.x, 0, cfg.position.z);
    group.rotation.y = cfg.rotationY;
    scene.add(group);

    const { width, height, depth, rowYs, slotsPerRow } = cfg;
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x241a12, roughness: 0.85, metalness: 0.05 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 0.55, metalness: 0.3 });
    const neonMat = new THREE.MeshStandardMaterial({ color: 0xeab06a, emissive: 0xeab06a, emissiveIntensity: 1.4 });

    const back = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.08), woodMat);
    back.position.set(0, height / 2, -depth / 2);
    back.castShadow = true;
    back.receiveShadow = true;
    group.add(back);

    [-1, 1].forEach((side) => {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.14, height, depth), woodMat);
      panel.position.set((side * width) / 2, height / 2, 0);
      panel.castShadow = true;
      panel.receiveShadow = true;
      group.add(panel);

      // vertical neon edge accent
      const edge = new THREE.Mesh(
        new THREE.BoxGeometry(0.03, height - 0.2, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x5eead4, emissive: 0x5eead4, emissiveIntensity: 1.3 })
      );
      edge.position.set((side * width) / 2 + side * 0.09, height / 2, depth / 2 - 0.02);
      group.add(edge);
    });

    // top crown board
    const crown = new THREE.Mesh(new THREE.BoxGeometry(width + 0.16, 0.14, depth + 0.1), trimMat);
    crown.position.set(0, height + 0.05, 0);
    crown.castShadow = true;
    group.add(crown);

    const spacing = (width - 0.4) / slotsPerRow;
    const startX = -((slotsPerRow - 1) * spacing) / 2;
    const forwardWorld = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), cfg.rotationY);

    const unitSlots = [];

    rowYs.forEach((rowY, rowIdx) => {
      const board = new THREE.Mesh(new THREE.BoxGeometry(width - 0.08, 0.07, depth - 0.04), trimMat);
      board.position.set(0, rowY, 0);
      board.castShadow = true;
      board.receiveShadow = true;
      group.add(board);

      const strip = new THREE.Mesh(new THREE.BoxGeometry(width - 0.08, 0.02, 0.035), neonMat);
      strip.position.set(0, rowY - 0.045, depth / 2 - 0.04);
      group.add(strip);

      // tiny category plaque at the left end of the row
      const plaque = makeRowPlaque(cfg.categories[rowIdx % cfg.categories.length]);
      plaque.position.set(startX - spacing * 0.55, rowY + 0.05, depth / 2 - 0.06);
      group.add(plaque);

      for (let s = 0; s < slotsPerRow; s++) {
        const localX = startX + s * spacing;
        unitSlots.push({
          localBase: new THREE.Vector3(localX, rowY, depth / 2 - 0.42),
          group,
          forward: forwardWorld,
          unitId: cfg.id,
          rowIdx,
          slotIdx: s,
        });
      }
    });

    group.updateMatrixWorld(true);
    return unitSlots;
  }

  function makeRowPlaque(label) {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 40;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(8,10,16,0.85)";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#5eead4";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, c.width - 2, c.height - 2);
    ctx.fillStyle = "#5eead4";
    ctx.font = "700 18px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label.toUpperCase(), c.width / 2, c.height / 2 + 1);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), mat);
    return mesh;
  }

  function buildAllShelves() {
    const rowYs = [1.0, 2.85, 4.7, 6.5];
    const shelfDefs = [
      { id: "back-left", position: { x: -7.2, z: -11.4 }, rotationY: 0, categories: ["Fiction", "Mystery", "Poetry", "Biography"] },
      { id: "back-right", position: { x: 7.2, z: -11.4 }, rotationY: 0, categories: ["Science Fiction", "Fantasy", "History", "Science"] },
      { id: "left-wall", position: { x: -16.6, z: -2 }, rotationY: Math.PI / 2, categories: ["Fiction", "Fantasy", "Mystery", "Science"] },
      { id: "right-wall", position: { x: 16.6, z: -2 }, rotationY: -Math.PI / 2, categories: ["History", "Biography", "Poetry", "Science Fiction"] },
    ];
    const slotsPerRow = 9;

    const perUnitSlots = shelfDefs.map((def) =>
      buildShelfUnit({ ...def, width: 6.6, height: 7.2, depth: 1.0, rowYs, slotsPerRow })
    );

    // Interleave row-by-row, position-by-position, across every unit in turn.
    // This way a small catalog fills the bottom row of *every* shelf first
    // instead of completely filling one unit before the next is touched —
    // the room reads as "a library" rather than "one full case, three empty".
    shelfSlots = [];
    for (let r = 0; r < rowYs.length; r++) {
      for (let p = 0; p < slotsPerRow; p++) {
        perUnitSlots.forEach((unitSlots) => {
          shelfSlots.push(unitSlots[r * slotsPerRow + p]);
        });
      }
    }
  }

  function buildDesk() {
    const deskGroup = new THREE.Group();
    deskGroup.position.set(0, 0, 8.6);
    scene.add(deskGroup);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x2c2014, roughness: 0.7, metalness: 0.1 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.18, 2.0), woodMat);
    top.position.set(0, 1.0, 0);
    top.castShadow = true;
    top.receiveShadow = true;
    deskGroup.add(top);

    [-2.7, 2.7].forEach((x) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.0, 1.8), woodMat);
      leg.position.set(x, 0.5, 0);
      leg.castShadow = true;
      deskGroup.add(leg);
    });

    // a small brass desk lamp prop, purely decorative + a warm point light
    const lampGroup = new THREE.Group();
    lampGroup.position.set(2.5, 1.09, -0.55);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.05, 16), new THREE.MeshStandardMaterial({ color: 0xb08a4e, metalness: 0.6, roughness: 0.3 }));
    lampGroup.add(base);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.55, 8), new THREE.MeshStandardMaterial({ color: 0xb08a4e, metalness: 0.6, roughness: 0.3 }));
    arm.position.set(0, 0.28, 0);
    arm.rotation.z = 0.35;
    lampGroup.add(arm);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.22, 16, 1, true), new THREE.MeshStandardMaterial({ color: 0xeab06a, emissive: 0xeab06a, emissiveIntensity: 0.6, side: THREE.DoubleSide }));
    shade.position.set(0.19, 0.56, 0);
    shade.rotation.z = Math.PI + 0.35;
    lampGroup.add(shade);
    deskGroup.add(lampGroup);

    const deskLamp = new THREE.PointLight(0xeab06a, 1.0, 6, 2);
    deskLamp.position.set(2.5, 1.7, -0.55);
    deskGroup.add(deskLamp);
    lamps.push({ light: deskLamp, base: 1.0, phase: Math.random() * Math.PI * 2 });

    // small brass plaque
    const plaque = makeRowPlaque("Returns Desk");
    plaque.scale.set(2.4, 2.4, 1);
    plaque.position.set(0, 1.5, -1.0);
    deskGroup.add(plaque);

    // desk slots: 3 x 4 grid for stacking borrowed volumes, lying flat
    deskSlots = [];
    const flatQuatLocal = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    const cols = 4, rowsN = 2;
    const cellW = 1.3, cellD = 0.85;
    for (let r = 0; r < rowsN; r++) {
      for (let c = 0; c < cols; c++) {
        const lx = (c - (cols - 1) / 2) * cellW;
        const lz = (r - (rowsN - 1) / 2) * cellD - 0.1;
        deskSlots.push({
          localBase: new THREE.Vector3(lx, 1.09, lz),
          group: deskGroup,
          quaternionLocal: flatQuatLocal,
        });
      }
    }
  }

  function buildParticles() {
    const COUNT = 160;
    const positions = new Float32Array(COUNT * 3);
    for (let i = 0; i < COUNT; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 30;
      positions[i * 3 + 1] = Math.random() * 8 + 0.3;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 20;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x9fd8ff,
      size: 0.035,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    particleSystem = new THREE.Points(geo, mat);
    scene.add(particleSystem);
  }

  /* ============================================================
     6. BOOK TEXTURE + MESH FACTORY
     ============================================================ */

  function fitFont(ctx, text, maxWidth, baseSize, weight = 700, family = "Georgia, serif") {
    let size = baseSize;
    ctx.font = `${weight} ${size}px ${family}`;
    while (ctx.measureText(text).width > maxWidth && size > 9) {
      size -= 1;
      ctx.font = `${weight} ${size}px ${family}`;
    }
    return size;
  }

  function createSpineTexture(book) {
    const w = 110, h = 420;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, shadeColor(book.color, 14).getStyle());
    grad.addColorStop(0.5, book.color);
    grad.addColorStop(1, shadeColor(book.color, -22).getStyle());
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const ink = luminance(book.color) > 0.55 ? "#11141c" : "#f4f1e8";

    // decorative bands
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fillRect(0, 22, w, 5);
    ctx.fillRect(0, h - 40, w, 5);

    // rotated title (reads bottom-to-top, like a real spine)
    ctx.save();
    ctx.translate(w / 2, h / 2 + 6);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitFont(ctx, book.title.toUpperCase(), h - 110, 27);
    ctx.fillText(book.title.toUpperCase(), 0, 0);
    ctx.restore();

    // small author caption near the top
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.85;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitFont(ctx, book.author, w - 14, 13, 600, "Inter, sans-serif");
    let authorLabel = book.author;
    while (ctx.measureText(authorLabel).width > w - 14 && authorLabel.length > 3) {
      authorLabel = authorLabel.slice(0, -1);
    }
    ctx.fillText(authorLabel.length < book.author.length ? authorLabel + "\u2026" : authorLabel, w / 2, 13);
    ctx.globalAlpha = 1;

    // category chip near the bottom
    const abbr = CATEGORY_ABBR[book.category] || "GEN";
    ctx.fillStyle = "rgba(0,0,0,0.4)";
    const chipW = 46;
    ctx.fillRect(w / 2 - chipW / 2, h - 28, chipW, 16);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 11px 'JetBrains Mono', monospace";
    ctx.fillText(abbr, w / 2, h - 20);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }

  function createBookMesh(book) {
    const rng = mulberry32(hashString(book.id));
    const thickness = 0.34 + rng() * 0.24;
    const height = 1.55 + rng() * 0.55;
    const depth = 0.74 + rng() * 0.16;

    const geo = new THREE.BoxGeometry(thickness, height, depth);
    const sideColor = shadeColor(book.color, -16);
    const plainMat = new THREE.MeshStandardMaterial({ color: sideColor, roughness: 0.78, metalness: 0.04 });
    const spineTex = createSpineTexture(book);
    const spineMat = new THREE.MeshStandardMaterial({ map: spineTex, roughness: 0.5, metalness: 0.06 });

    // BoxGeometry material order: [+X, -X, +Y, -Y, +Z, -Z] — index 4 (+Z) is the spine
    const mesh = new THREE.Mesh(geo, [plainMat, plainMat, plainMat, plainMat, spineMat, plainMat]);
    mesh.castShadow = true;
    mesh.receiveShadow = false;

    mesh.userData.bookId = book.id;
    mesh.userData.height = height;
    mesh.userData.hoverLift = 0;
    mesh.userData.targetLift = 0;
    mesh.userData.targetPos = mesh.position.clone();
    mesh.userData.targetQuat = mesh.quaternion.clone();
    mesh.userData.forward = new THREE.Vector3(0, 0, 1);
    mesh.userData.baseEmissive = 0;
    mesh.userData.dimmed = false;

    return mesh;
  }

  function disposeBookMesh(mesh) {
    mesh.geometry.dispose();
    mesh.material.forEach((m) => {
      if (m.map) m.map.dispose();
      m.dispose();
    });
  }

  /* ============================================================
     7. LAYOUT ENGINE
     ============================================================ */

  function getOrCreateMesh(book) {
    let mesh = state.bookMeshes.get(book.id);
    if (!mesh) {
      mesh = createBookMesh(book);
      mesh.scale.setScalar(0.001);
      bookGroup.add(mesh);
      state.bookMeshes.set(book.id, mesh);
      addTween({
        duration: 480,
        easing: easeOutBack,
        onUpdate: (e) => mesh.scale.setScalar(Math.max(0.001, e)),
      });
    }
    return mesh;
  }

  function placeOnShelf(book, slot) {
    const mesh = getOrCreateMesh(book);
    const height = mesh.userData.height;
    const local = new THREE.Vector3(slot.localBase.x, slot.localBase.y + height / 2, slot.localBase.z);
    const worldPos = slot.group.localToWorld(local.clone());
    const worldQuat = slot.group.getWorldQuaternion(new THREE.Quaternion());
    const forwardWorld = slot.forward.clone();

    mesh.userData.targetPos.copy(worldPos);
    mesh.userData.targetQuat.copy(worldQuat);
    mesh.userData.forward.copy(forwardWorld);
    mesh.userData.onDesk = false;
  }

  function placeOnDesk(book, slot, layer) {
    const mesh = getOrCreateMesh(book);
    const local = slot.localBase.clone();
    local.y += layer * 0.1;
    const worldPos = slot.group.localToWorld(local.clone());
    const groupQuat = slot.group.getWorldQuaternion(new THREE.Quaternion());
    const worldQuat = groupQuat.clone().multiply(slot.quaternionLocal);

    mesh.userData.targetPos.copy(worldPos);
    mesh.userData.targetQuat.copy(worldQuat);
    mesh.userData.forward.set(0, 1, 0);
    mesh.userData.onDesk = true;
  }

  function relayout() {
    const available = state.books
      .filter((b) => b.status === "available")
      .sort((a, b) => a.shelfOrder - b.shelfOrder);
    const borrowed = state.books
      .filter((b) => b.status === "borrowed")
      .sort((a, b) => a.shelfOrder - b.shelfOrder);

    available.forEach((book, i) => {
      if (shelfSlots.length === 0) return;
      const slot = shelfSlots[i % shelfSlots.length];
      placeOnShelf(book, slot);
    });

    borrowed.forEach((book, i) => {
      if (deskSlots.length === 0) return;
      const slot = deskSlots[i % deskSlots.length];
      const layer = Math.floor(i / deskSlots.length);
      placeOnDesk(book, slot, layer);
    });

    // remove meshes for books that no longer exist
    const liveIds = new Set(state.books.map((b) => b.id));
    state.bookMeshes.forEach((mesh, id) => {
      if (!liveIds.has(id)) {
        bookGroup.remove(mesh);
        disposeBookMesh(mesh);
        state.bookMeshes.delete(id);
      }
    });
  }

  /* ============================================================
     8. RAYCASTING — HOVER + CLICK
     ============================================================ */

  let pointerDownInfo = null;

  function findBookMesh(obj) {
    let cur = obj;
    while (cur) {
      if (cur.userData && cur.userData.bookId) return cur;
      cur = cur.parent;
    }
    return null;
  }

  function castAtClient(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(bookGroup.children, true);
    if (hits.length === 0) return null;
    return findBookMesh(hits[0].object);
  }

  function setHover(mesh) {
    if (state.hoveredId === (mesh ? mesh.userData.bookId : null)) return;

    // clear old hover
    if (state.hoveredId) {
      const old = state.bookMeshes.get(state.hoveredId);
      if (old) {
        old.userData.targetLift = 0;
        old.material[4].emissive.setHex(0x000000);
        old.material[4].emissiveIntensity = 0;
        old.material[0].emissive.setHex(0x000000);
        old.material[0].emissiveIntensity = 0;
      }
    }

    state.hoveredId = mesh ? mesh.userData.bookId : null;

    if (mesh) {
      mesh.userData.targetLift = 0.34;
      const book = state.books.find((b) => b.id === mesh.userData.bookId);
      const glow = new THREE.Color(book ? book.color : 0x5eead4);
      mesh.material[4].emissive.copy(glow);
      mesh.material[4].emissiveIntensity = 0.55;
      mesh.material[0].emissive.copy(glow);
      mesh.material[0].emissiveIntensity = 0.3;
    }
  }

  function onPointerMove(ev) {
    const mesh = castAtClient(ev.clientX, ev.clientY);
    setHover(mesh);

    const tooltip = document.getElementById("tooltip");
    if (mesh) {
      const book = state.books.find((b) => b.id === mesh.userData.bookId);
      if (book) {
        tooltip.innerHTML = `<strong>${escapeHtml(book.title)}</strong><span>${escapeHtml(book.author)}</span><span class="tt-status status-badge ${book.status}">${book.status === "available" ? "On shelf" : "Checked out"}</span>`;
        tooltip.style.left = ev.clientX + "px";
        tooltip.style.top = ev.clientY + "px";
        tooltip.classList.remove("hidden");
        renderer.domElement.style.cursor = "pointer";
      }
    } else {
      tooltip.classList.add("hidden");
      renderer.domElement.style.cursor = "default";
    }
  }

  function onPointerLeave() {
    setHover(null);
    document.getElementById("tooltip").classList.add("hidden");
  }

  function onPointerDown(ev) {
    pointerDownInfo = { x: ev.clientX, y: ev.clientY, t: performance.now() };
  }

  function onPointerUp(ev) {
    if (!pointerDownInfo) return;
    const dx = ev.clientX - pointerDownInfo.x;
    const dy = ev.clientY - pointerDownInfo.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const dt = performance.now() - pointerDownInfo.t;
    pointerDownInfo = null;
    if (dist > 6 || dt > 500) return; // it was a drag/orbit, not a click

    const mesh = castAtClient(ev.clientX, ev.clientY);
    if (mesh) {
      const book = state.books.find((b) => b.id === mesh.userData.bookId);
      if (book) openModal(book.id);
    }
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  /* ============================================================
     9. UI RENDERING
     ============================================================ */

  function getFilteredBooks() {
    const term = state.searchTerm.trim().toLowerCase();
    return state.books
      .filter((b) => {
        if (term && !(b.title.toLowerCase().includes(term) || b.author.toLowerCase().includes(term))) return false;
        if (state.categoryFilterValue && b.category !== state.categoryFilterValue) return false;
        if (state.statusFilterValue && b.status !== state.statusFilterValue) return false;
        return true;
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  function bookCardHtml(book, { showLocate = true } = {}) {
    const statusLabel = book.status === "available" ? "On shelf" : "Checked out";
    const actionIcon = book.status === "available" ? "↗" : "↩";
    const actionTitle = book.status === "available" ? "Borrow" : "Return";
    return `
      <div class="book-card ${book.status === "borrowed" ? "is-borrowed" : ""}" data-id="${book.id}">
        <div class="card-swatch" style="background:${book.color};color:${book.color}"></div>
        <div class="card-info">
          <div class="card-title">${escapeHtml(book.title)}</div>
          <div class="card-author">${escapeHtml(book.author)}</div>
          <div class="card-meta">
            <span class="status-badge ${book.status}">${statusLabel}</span>
            <span class="card-isbn">${escapeHtml(book.isbn)}</span>
          </div>
        </div>
        <div class="card-actions">
          <button class="icon-action" data-action="toggle" data-id="${book.id}" title="${actionTitle}">${actionIcon}</button>
          ${showLocate ? `<button class="icon-action" data-action="locate" data-id="${book.id}" title="Locate">⌖</button>` : ""}
          <button class="icon-action danger" data-action="delete" data-id="${book.id}" title="Remove">✕</button>
        </div>
      </div>`;
  }

  function renderBookList() {
    const list = document.getElementById("book-list");
    const empty = document.getElementById("catalog-empty");
    const filtered = getFilteredBooks();
    document.getElementById("list-count").textContent = `${filtered.length} book${filtered.length === 1 ? "" : "s"}`;

    if (filtered.length === 0) {
      list.innerHTML = "";
      empty.classList.remove("hidden");
    } else {
      empty.classList.add("hidden");
      list.innerHTML = filtered.map((b) => bookCardHtml(b)).join("");
    }

    // visually dim non-matching books in the 3D scene when searching/filtering
    const term = state.searchTerm.trim().toLowerCase();
    const filtering = !!term || !!state.categoryFilterValue || !!state.statusFilterValue;
    const matchIds = new Set(filtered.map((b) => b.id));
    state.bookMeshes.forEach((mesh, id) => {
      const dim = filtering && !matchIds.has(id);
      mesh.userData.dimmed = dim;
      mesh.material.forEach((m) => (m.opacity = dim ? 0.22 : 1, m.transparent = dim));
    });
  }

  function renderDeskList() {
    const list = document.getElementById("desk-list");
    const empty = document.getElementById("desk-empty");
    const borrowed = state.books.filter((b) => b.status === "borrowed").sort((a, b) => a.shelfOrder - b.shelfOrder);
    if (borrowed.length === 0) {
      list.innerHTML = "";
      empty.classList.remove("hidden");
    } else {
      empty.classList.add("hidden");
      list.innerHTML = borrowed.map((b) => bookCardHtml(b, { showLocate: false })).join("");
    }
  }

  let statAnimFrame = { total: 0, available: 0, borrowed: 0 };
  function updateStats() {
    const total = state.books.length;
    const available = state.books.filter((b) => b.status === "available").length;
    const borrowed = total - available;

    animateStatValue("stat-total", statAnimFrame.total, total);
    animateStatValue("stat-available", statAnimFrame.available, available);
    animateStatValue("stat-borrowed", statAnimFrame.borrowed, borrowed);
    statAnimFrame = { total, available, borrowed };
  }

  function animateStatValue(elId, from, to) {
    const el = document.getElementById(elId);
    if (from === to) {
      el.textContent = to;
      return;
    }
    addTween({
      duration: 420,
      easing: easeInOutCubic,
      onUpdate: (e) => {
        el.textContent = Math.round(from + (to - from) * e);
      },
      onComplete: () => {
        el.textContent = to;
      },
    });
  }

  function populateCategoryFilter() {
    const select = document.getElementById("category-filter");
    const current = select.value;
    const cats = Array.from(new Set(state.books.map((b) => b.category))).sort();
    select.innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    select.value = current;
  }

  function refreshAllUI() {
    renderBookList();
    renderDeskList();
    updateStats();
    populateCategoryFilter();
  }

  /* ---- Modal ---- */

  function openModal(bookId) {
    const book = state.books.find((b) => b.id === bookId);
    if (!book) return;
    state.selectedId = bookId;

    document.getElementById("modal-category").textContent = book.category;
    document.getElementById("modal-title").textContent = book.title;
    document.getElementById("modal-author").textContent = book.author;
    document.getElementById("modal-isbn").textContent = book.isbn;
    document.getElementById("modal-added").textContent = formatDate(book.addedAt);

    const statusEl = document.getElementById("modal-status");
    statusEl.innerHTML = `<span class="status-badge ${book.status}">${book.status === "available" ? "On shelf" : "Checked out"}</span>`;

    document.getElementById("modal-spine").style.background = `linear-gradient(180deg, ${book.color}, ${shadeColor(book.color, -30).getStyle()})`;

    const actionBtn = document.getElementById("modal-action-btn");
    actionBtn.textContent = book.status === "available" ? "Borrow this book" : "Return to shelf";
    actionBtn.onclick = () => {
      if (book.status === "available") borrowBook(book.id);
      else returnBook(book.id);
      openModal(book.id); // refresh modal contents in place
    };

    document.getElementById("modal-locate-btn").onclick = () => locateBook(book.id);
    document.getElementById("modal-delete-btn").onclick = () => {
      if (confirm(`Remove "${book.title}" from the Athenaeum permanently?`)) {
        removeBook(book.id);
        closeModal();
      }
    };

    document.getElementById("modal-backdrop").classList.remove("hidden");
  }

  function closeModal() {
    document.getElementById("modal-backdrop").classList.add("hidden");
    state.selectedId = null;
  }

  /* ---- Toasts ---- */

  function showToast(message, type = "info", duration = 3200) {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast ${type === "warn" ? "toast-warn" : type === "danger" ? "toast-danger" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("toast-out");
      setTimeout(() => toast.remove(), 260);
    }, duration);
  }

  /* ---- Camera fly-to ---- */

  function locateBook(bookId) {
    const mesh = state.bookMeshes.get(bookId);
    const book = state.books.find((b) => b.id === bookId);
    if (!mesh || !book) return;

    if (book.status === "borrowed") {
      showToast(`"${book.title}" is currently on your desk, not the shelf.`, "warn");
    }

    const targetPos = mesh.userData.targetPos.clone();
    const forward = mesh.userData.forward.clone();
    const camEnd = targetPos.clone().add(forward.clone().multiplyScalar(3.6)).add(new THREE.Vector3(0, 0.6, 0));
    const lookEnd = targetPos.clone();

    const camStart = camera.position.clone();
    const lookStart = controls.target.clone();

    closeModal();
    addTween({
      duration: 1000,
      easing: easeInOutCubic,
      onUpdate: (e) => {
        camera.position.lerpVectors(camStart, camEnd, e);
        controls.target.lerpVectors(lookStart, lookEnd, e);
      },
    });

    setHover(mesh);
    clearTimeout(locateBook._t);
    locateBook._t = setTimeout(() => setHover(null), 1800);
  }

  /* ============================================================
     10. CRUD ACTIONS
     ============================================================ */

  function addBookFromForm() {
    const title = document.getElementById("input-title").value.trim();
    const author = document.getElementById("input-author").value.trim();
    const isbn = document.getElementById("input-isbn").value.trim();
    const category = document.getElementById("input-category").value;
    const color = document.getElementById("input-color").value;
    const shelveNow = document.getElementById("input-available").checked;
    const hint = document.getElementById("form-hint");

    if (!title || !author || !isbn) {
      hint.textContent = "Title, author, and ISBN are required.";
      return;
    }
    if (state.books.some((b) => b.isbn.toLowerCase() === isbn.toLowerCase())) {
      hint.textContent = "A book with this ISBN already exists in the catalog.";
      return;
    }
    hint.textContent = "";

    const maxOrder = state.books.reduce((m, b) => Math.max(m, b.shelfOrder), -1);
    const book = {
      id: generateId(),
      title,
      author,
      isbn,
      category,
      color,
      status: shelveNow ? "available" : "borrowed",
      shelfOrder: maxOrder + 1,
      addedAt: Date.now(),
    };

    state.books.push(book);
    saveBooks();
    relayout();
    refreshAllUI();
    showToast(`"${title}" was added to the Athenaeum.`);

    document.getElementById("add-book-form").reset();
    document.getElementById("input-color").value = "#5eead4";
    document.getElementById("input-available").checked = true;
  }

  function removeBook(id) {
    const book = state.books.find((b) => b.id === id);
    if (!book) return;
    const mesh = state.bookMeshes.get(id);

    if (mesh) {
      const startScale = mesh.scale.x;
      addTween({
        duration: 320,
        easing: easeInOutCubic,
        onUpdate: (e) => mesh.scale.setScalar(Math.max(0.001, startScale * (1 - e))),
        onComplete: () => {
          state.books = state.books.filter((b) => b.id !== id);
          saveBooks();
          relayout();
          refreshAllUI();
        },
      });
    } else {
      state.books = state.books.filter((b) => b.id !== id);
      saveBooks();
      relayout();
      refreshAllUI();
    }
    showToast(`"${book.title}" was removed from the catalog.`, "warn");
  }

  function borrowBook(id) {
    const book = state.books.find((b) => b.id === id);
    if (!book || book.status === "borrowed") return;
    book.status = "borrowed";
    saveBooks();
    relayout();
    refreshAllUI();
    showToast(`You borrowed "${book.title}". Enjoy the read!`);
  }

  function returnBook(id) {
    const book = state.books.find((b) => b.id === id);
    if (!book || book.status === "available") return;
    book.status = "available";
    saveBooks();
    relayout();
    refreshAllUI();
    showToast(`"${book.title}" was returned to the shelf.`);
  }

  /* ============================================================
     11. EVENT WIRING
     ============================================================ */

  function wireUI() {
    // tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
        state.activeTab = btn.dataset.tab;
      });
    });

    // panel collapse toggle
    document.getElementById("panel-toggle").addEventListener("click", () => {
      document.getElementById("side-panel").classList.toggle("collapsed");
    });

    // search + filters
    const searchInput = document.getElementById("search-input");
    const clearBtn = document.getElementById("search-clear");
    searchInput.addEventListener("input", () => {
      state.searchTerm = searchInput.value;
      clearBtn.classList.toggle("hidden", !searchInput.value);
      renderBookList();
    });
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      state.searchTerm = "";
      clearBtn.classList.add("hidden");
      renderBookList();
    });
    document.getElementById("category-filter").addEventListener("change", (e) => {
      state.categoryFilterValue = e.target.value;
      renderBookList();
    });
    document.getElementById("status-filter").addEventListener("change", (e) => {
      state.statusFilterValue = e.target.value;
      renderBookList();
    });

    // delegated clicks on catalog + desk lists
    ["book-list", "desk-list"].forEach((listId) => {
      document.getElementById(listId).addEventListener("click", (ev) => {
        const actionBtn = ev.target.closest("[data-action]");
        if (actionBtn) {
          const id = actionBtn.dataset.id;
          const action = actionBtn.dataset.action;
          const book = state.books.find((b) => b.id === id);
          if (!book) return;
          if (action === "toggle") {
            book.status === "available" ? borrowBook(id) : returnBook(id);
          } else if (action === "delete") {
            if (confirm(`Remove "${book.title}" from the Athenaeum permanently?`)) removeBook(id);
          } else if (action === "locate") {
            locateBook(id);
          }
          return;
        }
        const card = ev.target.closest(".book-card");
        if (card) openModal(card.dataset.id);
      });
    });

    // add book form
    document.getElementById("add-book-form").addEventListener("submit", (e) => {
      e.preventDefault();
      addBookFromForm();
    });

    // modal close
    document.getElementById("modal-close").addEventListener("click", closeModal);
    document.getElementById("modal-backdrop").addEventListener("click", (e) => {
      if (e.target.id === "modal-backdrop") closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeModal();
    });
  }

  /* ============================================================
     12. ANIMATE LOOP + BOOT
     ============================================================ */

  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, clock.getDelta());
    const now = performance.now();

    updateTweens(now);
    controls.update();
    camera.position.x = THREE.MathUtils.clamp(camera.position.x, -15, 15);
    camera.position.y = THREE.MathUtils.clamp(camera.position.y, 0.6, 8.5);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z, -9, 12);

    // lamp flicker
    lamps.forEach((l) => {
      l.phase += dt * 1.6;
      l.light.intensity = l.base + Math.sin(l.phase) * 0.06 + (Math.random() - 0.5) * 0.015;
    });

    // drifting dust motes
    if (particleSystem) {
      particleSystem.rotation.y += dt * 0.01;
      const pos = particleSystem.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + dt * 0.06;
        if (y > 8.3) y = 0.2;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }

    // ease every book mesh toward its target transform + hover lift
    const followFactor = 1 - Math.exp(-7 * dt);
    state.bookMeshes.forEach((mesh) => {
      mesh.userData.hoverLift += (mesh.userData.targetLift - mesh.userData.hoverLift) * (1 - Math.exp(-10 * dt));
      const desired = mesh.userData.targetPos.clone().add(mesh.userData.forward.clone().multiplyScalar(mesh.userData.hoverLift));
      mesh.position.lerp(desired, followFactor);
      mesh.quaternion.slerp(mesh.userData.targetQuat, followFactor);
    });

    renderer.render(scene, camera);
  }

  function boot() {
    let stored = loadBooks();
    if (!stored || stored.length === 0) {
      stored = buildSeedBooks();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
      } catch (e) {
        /* ignore */
      }
    }
    state.books = stored;

    initScene();
    relayout();
    wireUI();
    refreshAllUI();
    animate();

    // fake loading progress, then reveal the scene
    const fill = document.getElementById("loading-bar-fill");
    let progress = 0;
    const interval = setInterval(() => {
      progress += 8 + Math.random() * 18;
      fill.style.width = Math.min(100, progress) + "%";
      if (progress >= 100) {
        clearInterval(interval);
        setTimeout(() => document.getElementById("loading-screen").classList.add("hidden"), 250);
      }
    }, 90);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
