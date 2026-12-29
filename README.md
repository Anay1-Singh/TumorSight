# <img src="public/icon-192.png" width="40" alt="" align="absmiddle"> TumorSight

[Explore TumorSight](https://tumorsight-nine.vercel.app/) · [Vector logo](public/logo.svg)

A full-colour, scroll-controlled anatomy study for a 2D brain MRI research prototype. Run `npm ci` and `npm run dev`. Build a static site in `dist` with `npm run build`.

The [PyTorch classifier baseline](classifier/README.md) runs separately from the landing page. Cheng v8 supports tumour-type classification only. A four-class run requires verified no-tumour controls.

[Research progress](PROGRESS.md) · [Segmentation and CPU checks](segmentation/README.md) · [Live demo](https://tumorsight-nine.vercel.app/)

Patient records, model weights and detailed confirmation outputs stay local. The progress report includes aggregate findings and identifies local sources.

## Animation

Drag the model in any direction or focus it and use the arrow keys. Labels follow the selected surface points. Scrolling blends the model back to the guided angle as playback continues. Reset view, a double-click or Home restores the angle in place. On touch screens, swipe outside the model to scroll. The frame slider seeks immediately. Scroll playback moves at 48 timeline frames per second until it reaches the requested position. Reduced motion skips the travel.

WebGL 2 interpolates the 337 camera and part transforms at display refresh. The browser decompresses `public/brain.bin` with DecompressionStream. Run `node anatomy.mjs --interactive` with the sources below to rebuild it. If this renderer is unavailable, the original image sequence supports scrolling without free rotation.

The sequence consists of 337 individually rendered 1440 × 1440 WebP images. The hemispheres separate to reveal the ventricles, thalami, putamen and other deep structures. The final move approaches a 3D tumour-core mesh and turns around it. The frame slider and the page scrollbar drive the same sequence. The browser decodes a small moving window of frames. The projected label positions are stored in `src/positions.json`.

The Results panel reports the [held-out three-class baseline](src/baseline.json). The animation is independent of the classifier. This is an exploded anatomical illustration assembled from separate datasets. The coloured ventricle models represent spaces. The fibre fan and branching vessels are hand-designed curves rendered as tapered tubes. Spacing, tumour placement, lighting and tissue colours are illustrative. The animation is not a patient reconstruction or a diagnostic tool. Medical decisions require a doctor.

## Verification

Run `node orbit-check.mjs` to check playback speed and free rotation in Chrome. Run `node touch-check.mjs` to check touch controls in mobile emulation and image fallback.

With Chrome installed and the site running on localhost port 5173, run `npm test` for five viewport sizes and `node motion-check.mjs` for the reversible motion check and ten-frame contact sheet. Set TEST_URL to check another server.

## Reproducing the images

The checked-in images are ready to use. To regenerate them from the sources, save these assets beside `anatomy.mjs`.

- FreeSurfer fsaverage pial geometry from TemplateFlow. Download [L.gii](https://templateflow.s3.amazonaws.com/tpl-fsaverage/tpl-fsaverage_hemi-L_den-164k_pial.surf.gii) and [R.gii](https://templateflow.s3.amazonaws.com/tpl-fsaverage/tpl-fsaverage_hemi-R_den-164k_pial.surf.gii) with those short filenames.
- Klein and Tourville, 2012. Download the [Mindboggle DKT31 atlas](https://templateflow.s3.amazonaws.com/tpl-MNI152NLin2009cAsym/tpl-MNI152NLin2009cAsym_atlas-DKT31_res-2_dseg.nii.gz) as `atlas.gz`.
- Run `node source.cjs` with curl.exe installed to fetch just the BRATS_206 label file from the Medical Segmentation Decathlon Task 01 archive.

Run `node anatomy.mjs` to render every frame and regenerate label anchors. The optional `--sample` flag renders just chapter stops. The optional `--sweep` flag renders every twelfth frame. The tumour illustration uses a smoothed mesh of the largest connected component of the filtered union of labels 2 and 3. It omits small disconnected regions and oedema.

Keep the [source and licence credits](public/MRI.txt) and [FreeSurfer licence](public/FreeSurfer.txt) with distributions. Motion and editorial reference from [Ambrine by Viktor Oddy](https://dribbble.com/shots/27974617-Ambrine-Perfume-Scroll-Story-Website).
