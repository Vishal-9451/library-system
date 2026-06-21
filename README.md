# 🔮 The Nocturne Athenaeum — 3D Library Management System

A fully interactive, visually immersive **3D Library** built with Three.js.
All data persists in `localStorage` — no server, no build step.
Open `index.html` and you're in.

---

## 🚀 How to Run

### Option A — Just double-click (simplest)
1. Unzip / open the project folder
2. Double-click **`index.html`**
3. That's it — the CDN scripts load automatically

> **Note:** Some browsers block CDN scripts on `file://` URLs.
> If the 3D scene doesn't appear, use **Option B**.

### Option B — Local development server (recommended)

**Python (built-in, no install):**
```bash
cd library3d/
python3 -m http.server 8080
# open http://localhost:8080 in your browser
```

**VS Code:** Install the *Live Server* extension → right-click `index.html` → *Open with Live Server*

**Node / npx:**
```bash
npx serve .
```

---

## 🎮 Controls

| Action | How |
|--------|-----|
| **Orbit** | Left-click + drag on the 3D scene |
| **Zoom** | Mouse-wheel / pinch |
| **Inspect a book** | Click a 3D book spine |
| **Hover info** | Move mouse over any spine |
| **Toggle panel** | ≡ button (top-right) |

---

## ✨ Features

### 3D Scene
- Immersive library room — wood-plank floor, panelled walls, three moonlit windows, neon kick-strips
- Four independent bookshelf units spread around the room (back wall × 2, left wall, right wall)
- A librarian's Returns Desk with a brass desk lamp at the front
- Procedural canvas textures — no external image assets
- Ambient + hemispherical + directional (moonlight) lighting + 7 warm point lamps with flicker animation
- Floating dust-mote particle system
- Cinematic intro camera movement on first load

### Books
- Every book is a **unique 3D mesh** with its own procedurally-generated canvas spine texture (title, author, category chip)
- Deterministic random dimensions and colour shading per ISBN/ID
- Hover: book lifts forward + emissive glow highlights the spine
- Click any spine → **Book Detail Modal** (full metadata + actions)
- **Locate on shelf**: smooth camera fly-to that brings the camera face-to-face with the chosen spine

### Library Management
| Feature | Where |
|---------|-------|
| **Add book** | *Add Book* tab (title, author, ISBN, category, spine colour) |
| **Borrow** | Modal → *Borrow this book* / list card `↗` button |
| **Return** | Modal → *Return to shelf* / *My Desk* tab `↩` button |
| **Remove** | Modal → *Remove* / list card `✕` button (with confirmation) |
| **Search** | Real-time title/author filter in the *Catalog* tab |
| **Filter** | Category dropdown + Status dropdown |
| **3D dimming** | Non-matching books fade in the 3D scene while filtering |

### Persistence
All book data is saved to `localStorage` under the key
`nocturne_athenaeum_books_v1`. Survives page reloads and browser restarts.

---

## 📁 File Structure

```
library3d/
├── index.html   — HTML shell: loading screen, topbar, side panel, modal, toast container
├── style.css    — All CSS: dark neon theme, glassmorphism, responsive
├── script.js    — Three.js scene + all application logic (IIFE, ~1500 lines)
└── README.md    — This file
```

No build tools, no node_modules, no bundler. Three.js and OrbitControls
load from CDN at runtime.

---

## 🎨 Design Language

| Token | Value |
|-------|-------|
| Background | `#05070b` near-black |
| Accent — neon teal | `#5eead4` |
| Accent — brass amber | `#eab06a` |
| Danger | `#fb7185` |
| Display typeface | Fraunces (optical-size serif) |
| UI typeface | Inter |
| Mono / data | JetBrains Mono |

---

## 🏗 Architecture Notes

- **Single IIFE** in `script.js` — no global namespace pollution
- **Custom tween engine** — generic `addTween()` drives camera flights, scale-pops, stat counter animations, loading bar — no GSAP dependency
- **Deterministic PRNG** (Mulberry32) seeds book dimensions and spine colour variance from the book's ID, so visuals are stable across reloads
- **Canvas spine textures** — generated once per book; no server image assets needed
- **Raycasting** on `bookGroup` children only — fast even with 100+ books
- **Camera clamp** — prevents orbit from clipping through walls regardless of drag speed
- **Slot interleaving** — books are distributed evenly across all four shelf units row-by-row, so even a modest catalog (20–30 books) makes the whole room look populated
=======
# library-system
Java Console-Based Library Management System with OOP, File Handling, ArrayLists, Book Borrowing &amp; Member Management.