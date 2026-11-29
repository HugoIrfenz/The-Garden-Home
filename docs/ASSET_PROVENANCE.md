# Asset Provenance & Reference Limitations

## Reference Sites

- `https://garden-home-hugo.hugo-syarof.chatgpt.site/`
- `https://garden-home-hugo.hugo-syarof.chatgpt.site/characters/nixia/`

When this project was scaffolded, those URLs were not fetched or verified from a local export. Per the master specification:
- The five-bedroom starter floor plan (`garden_home_v1`) is an original, replaceable functional layout rather than a reconstruction of the live site.
- No external or private assets are hotlinked.

## Current Phase 1 Assets

- **Characters:** Programmatically drawn 2D canvas chibi billboards (`apps/web/src/garden/chibiSprites.ts`) using each character's palette and visual anchors (Angela, Vivianne, Nixia, Virelia, Zaria).
- **House & Furniture:** Primitive Three.js box/cylinder/sphere geometry (`apps/web/src/garden/GardenScene.tsx`).
- **License:** Original project code/placeholders; replaceable with verified canonical sprites or GLB models in later phases.
