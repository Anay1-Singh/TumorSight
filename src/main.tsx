import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/figtree";
import "@fontsource-variable/eb-garamond";
import "@fontsource-variable/eb-garamond/wght-italic.css";
import { runStory, stops, duration } from "./story";
import "./style.css";

const steps = [
  [
    "Overview",
    "Tumor",
    "Sight",
    "Brain MRI research",
    "Deep learning for detecting, classifying and outlining brain tumours in 2D MRI slices.",
  ],
  [
    "Cortex",
    "Outer",
    "folds",
    "Cerebral cortex",
    "The two hemispheres meet along a deep groove. As the brain turns, the hemispheres begin to separate.",
  ],
  [
    "Separate",
    "Two",
    "halves",
    "Cerebral hemispheres",
    "The hemispheres open to reveal a fan of pale fibres. The ridged cerebellum sits below them.",
  ],
  [
    "Anatomy",
    "Deep",
    "inside",
    "Anatomical atlas",
    "The brainstem and cerebellum move apart. Wider spacing reveals small clusters of tissue and branching vessels.",
  ],
  [
    "Deep anatomy",
    "Paired",
    "structures",
    "Inside the hemispheres",
    "The violet curves show the lateral ventricles. Below them, the two thalami sit on either side of the midline.",
  ],
  [
    "Location",
    "Closer",
    "look",
    "Illustrative placement",
    "Follow the red form as the view turns toward one hemisphere. Its shape comes from a labelled brain tumour scan.",
  ],
  [
    "Zoom",
    "Into the",
    "tumour",
    "BraTS 206",
    "The camera moves around the tumour core. The colours and surface detail are an artist’s interpretation of its shape.",
  ],
  [
    "Tumour",
    "Tumour",
    "core",
    "3D reference model",
    "This model shows the largest connected part of the labelled core. The research project studies individual 2D MRI slices.",
  ],
];
function go(i: number) {
  window.scrollTo({
    top:
      (stops[i] * (document.documentElement.scrollHeight - innerHeight)) /
      duration,
    behavior: "instant",
  });
}
function Arrow({ up = false }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      style={{ transform: up ? "rotate(180deg)" : "" }}
      aria-hidden
    >
      <path d="M12 2v19m-7-7 7 7 7-7" />
    </svg>
  );
}
function App() {
  const [active, setActive] = useState(0);
  const [hidden, hide] = useState(false);
  const [evaluation, showEvaluation] = useState(false);
  const root = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(() => runStory(root.current!, setActive), []);
  return (
    <main ref={root} data-step={active} data-hidden={hidden}>
      <header>
        <button className="brand" onClick={() => go(0)}>
          <img src="/logo.svg" width="36" height="36" alt="" />
          TumorSight
        </button>
        <button onClick={() => go(1)}>Anatomy</button>
        <button
          onClick={() => {
            showEvaluation(true);
            panel.current?.showModal();
          }}
        >
          Evaluation
        </button>
        <button
          className="about"
          onClick={() => {
            showEvaluation(false);
            panel.current?.showModal();
          }}
        >
          About project <span aria-hidden="true">+</span>
        </button>
      </header>
      <div className="figure">
        <div className="shadow" />
        <div className="volume">
          <canvas width="1440" height="1440" aria-hidden />
          <canvas
            className="orbit"
            tabIndex={-1}
            role="group"
            aria-label="Rotate anatomy with drag or arrow keys. Press Home to reset."
          />
          <svg className="markers" viewBox="0 0 100 100" aria-hidden="true">
            {[0, 1, 2, 3].map((i) => (
              <g key={i}>
                <path />
                <circle r=".65" />
                <text />
              </g>
            ))}
          </svg>
        </div>
      </div>
      <div className="depth">
        <button className="reset-view">Reset view ↺</button>
        <span>
          Frame <output>001</output> / 337
        </span>
        <input
          type="range"
          min="0"
          max="336"
          defaultValue="0"
          aria-label="Animation frame"
          onChange={(e) => {
            const p = Number(e.target.value) / 48;
            const i = Math.min(6, Math.floor(p));
            window.scrollTo({
              top:
                ((stops[i] + (p - i) * (stops[i + 1] - stops[i])) *
                  (document.documentElement.scrollHeight - innerHeight)) /
                duration,
              behavior: "instant",
            });
          }}
        />
      </div>
      <section aria-live="polite">
        {steps.map(([name, first, second, label, text], i) => {
          const Title = i === 0 ? "h1" : "h2";
          return (
            <article key={name} inert={i !== active}>
              <Title>
                {first}
                <br />
                <em>{second}.</em>
              </Title>
              <div className="note">
                <strong>{label}</strong>
                <p>{text}</p>
                {i === active && i > 0 && i < 7 && (
                  <button
                    className="compare"
                    aria-pressed={hidden}
                    onClick={() => hide(!hidden)}
                  >
                    {hidden ? "Show labels" : "Hide labels"}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>
      <aside aria-hidden="true">0{active + 1}</aside>
      <nav className="track" aria-label="Chapters">
        {steps.map(([name], i) => (
          <button
            key={i}
            aria-label={name}
            aria-current={i === active ? "step" : undefined}
            onClick={() => go(i)}
          >
            0{i + 1} &nbsp; {name}
          </button>
        ))}
      </nav>
      <footer>
        <span>Research prototype · Not for diagnosis</span>
        <button
          className="scroll"
          aria-label={
            active === 0
              ? "Explore workflow"
              : active === 7
                ? "Back to top"
                : "Next chapter"
          }
          onClick={() => go((active + 1) % steps.length)}
        >
          {active === 0
            ? "Scroll to explore"
            : active === 7
              ? "Back to top"
              : "Scroll to continue"}
          <Arrow up={active === 7} />
        </button>
        <span>
          {
            [
              "Anatomical model",
              "Surface anatomy",
              "Exploded view",
              "Mindboggle atlas",
              "Deep structures",
              "Illustrative location",
              "Tumour model",
              "BraTS 206",
            ][active]
          }
        </span>
      </footer>
      <dialog
        ref={panel}
        aria-label={evaluation ? "Evaluation plan" : "About TumorSight"}
        onClick={(e) => {
          if (e.target === panel.current) panel.current.close();
        }}
      >
        <div>
          <button
            className="close"
            aria-label="Close"
            onClick={() => panel.current?.close()}
          >
            ×
          </button>
          <img src="/logo.svg" width="42" height="42" alt="" />
          <h2>
            {evaluation ? (
              "Evaluation plan"
            ) : (
              <>
                About <em>TumorSight</em>
              </>
            )}
          </h2>
          <button
            className="compare"
            onClick={() => showEvaluation(!evaluation)}
          >
            {evaluation ? "About project" : "Evaluation plan"}
          </button>
          {evaluation ? (
            <>
              <p>
                A pretrained ResNet50 will classify 224 × 224 slices as glioma,
                meningioma, pituitary tumour or no tumour. A 2D U-Net will
                segment 256 × 256 slices. All slices from one patient will stay
                in one split. Only measurements from held-out patients will
                appear here. Test results are pending.
              </p>
              <p>
                Classification will use precision, recall and F1 per class, plus
                a confusion matrix. Segmentation will use Dice and IoU.
              </p>
            </>
          ) : (
            <>
              <p>
                This research prototype is not clinically validated or intended
                for diagnosis. Involve a doctor in any medical decision.
              </p>
              <p>
                The exploded view combines a modified{" "}
                <a href="https://www.templateflow.org/templates/fsaverage/">
                  FreeSurfer cortex
                </a>{" "}
                with inner structures from{" "}
                <a href="https://doi.org/10.3389/fnins.2012.00171">
                  Klein and Tourville’s Mindboggle DKT31 atlas
                </a>
                . The fibre bundles and branching vessels are artistic
                illustrations. <a href="/FreeSurfer.txt">FreeSurfer licence</a>{" "}
                · <a href="/MRI.txt">Credits and licences</a>
              </p>
              <p>
                The tumour mesh uses the largest connected region of the
                filtered core labels from{" "}
                <a href="https://www.nature.com/articles/s41467-022-30695-9">
                  Medical Segmentation Decathlon
                </a>
                , BraTS 206. Its location, tissue colours and textures are
                illustrative. This is not a patient reconstruction or a
                TumorSight prediction.
              </p>
            </>
          )}
        </div>
      </dialog>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
