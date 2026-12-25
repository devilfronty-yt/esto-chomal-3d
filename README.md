# ચોમલ ઈસ્ટો 3D (Chomal Isto 3D)

**Chomal Isto 3D** (`com.antigem.chomal.isto`, v1.0.0) is a Royal Gujarati Heritage 3D Chomal Isto (Ahmedabad Baji) board game built with Three.js, custom 3D `.glb` / `.fbx` models, physics-driven cowrie throws, Smart AI, and Pass-and-Play multiplayer.

## Features
- **3D Rosewood Board & Cowries**: Custom 3D board, cowrie shells, pawns, diya, lotus, shield, and crown models (`assets/models/`).
- **Gujarati & English i18n**: Full bilingual UI support (`js/i18n.js`).
- **Authentic Chomal Isto Rules**: 4-side turn lights/buttons, 100% random cowries, pair-move & pair-protection rules (`js/game-logic.js`).
- **Interactive 3D Critters & Finale**: Animated bee, butterfly, dragonfly, frog, and grasshopper (`js/critters-3d.js`) plus 3D Sutli Atom Bomb podium finale (`assets/bomb/`).
- **Rich SFX & Music**: Lobby music, cowrie shake/throw, wood hops, capture laughs, and funny SFX (`assets/sfx/`).

## Project Structure
```text
.
├── index.html          # Main entry point
├── app.js              # App bootstrap & UI controller
├── style.css           # Styling & layout
├── manifest.json       # Mini-app manifest (v1.0.0)
├── icon.png            # App icon
├── js/
│   ├── audio.js        # Audio manager
│   ├── critters-3d.js  # Animated 3D critters
│   ├── game-logic.js   # Core Chomal Isto rules & AI
│   ├── i18n.js         # Gujarati / English translations
│   ├── intro-3d.js     # 3D cowrie-collision splash
│   └── scene-3d.js     # 3D board, cowries & pawns scene
├── lib/                # Bundled Three.js, GLTFLoader, FBXLoader, fflate
└── assets/
    ├── models/         # .glb & .sculta 3D models + critters
    ├── bomb/           # Sutli Atom Bomb finale assets
    └── sfx/            # .ogg / .wav / .mp3 sound effects
```

## Running Locally
Serve the root directory over any static HTTP server (e.g., `npx serve .` or `python3 -m http.server 8080`) and open `index.html` in a browser.
Cloudflare private repository auto-deployment verification.
