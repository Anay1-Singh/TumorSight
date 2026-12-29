import baseline from "./baseline.json";
import smoke from "../segmentation/smoke.json";

const { test, splits } = baseline;
const names = ["Glioma", "Meningioma", "Pituitary"];
const percent = (n: number) => (100 * n).toFixed(2) + "%";
export const macroF1 = percent(test.macro_f1);

export function Results() {
  return (
    <div className="results">
      <strong>Held-out test · Three tumour types</strong>
      <p className="score">
        {macroF1} <em>macro F1</em>
      </p>
      <p>
        ResNet50 classified {splits.test.slices} MRI slices from{" "}
        {splits.test.patients} patients excluded from training and validation.
        Macro F1 gives each tumour type equal weight.
      </p>
      <table>
        <caption>Test results by tumour type</caption>
        <thead>
          <tr>
            {["Type", "Precision", "Recall", "F1", "Slices"].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {baseline.classes.map((label, i) => {
            const row = test.per_class[label as keyof typeof test.per_class];
            return (
              <tr key={label}>
                <th scope="row">{names[i]}</th>
                <td>{percent(row.precision)}</td>
                <td>{percent(row.recall)}</td>
                <td>{percent(row.f1)}</td>
                <td>{row.support}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <details>
        <summary>Confusion matrix</summary>
        <table>
          <caption>Rows show true types. Columns show predictions.</caption>
          <thead>
            <tr>
              <th scope="col">Actual</th>
              {names.map((n) => (
                <th key={n} scope="col">
                  {n}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {test.confusion_matrix.map((row, i) => (
              <tr key={names[i]}>
                <th scope="row">{names[i]}</th>
                {row.map((count, j) => (
                  <td key={j}>{count}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <h3>Errors clustered by patient</h3>
      <p>
        In validation, 8 of 35 patients accounted for 66 of 80 misclassified
        slices. Slices from one patient are correlated. With only 35 test
        patients, the slice-level score may vary substantially with the patient
        mix. We haven’t measured that uncertainty.
      </p>
      <details>
        <summary>Dataset and evaluation</summary>
        <p>
          <a href="https://doi.org/10.6084/m9.figshare.1512427.v8">
            Jun Cheng’s Figshare dataset, v8
          </a>{" "}
          (CC BY 4.0) contains 3,064 slices from 233 patients. We kept each
          patient in one split.
        </p>
        <table>
          <thead>
            <tr>
              <th>Split</th>
              <th>Patients</th>
              <th>Slices</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(splits).map(([name, s]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{s.patients}</td>
                <td>{s.slices.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          We fine-tuned an ImageNet-pretrained ResNet50 on CPU using 224 × 224
          slices. Validation loss selected epoch 2 of 5. Only the final
          classifier evaluation generated test predictions. Separate data checks
          covered mask dimensions and image–mask pairing.
        </p>
      </details>
      <h3>What’s still in progress</h3>
      <p>
        <b>Tumour detection.</b> All examples contain a tumour. We need verified
        no-tumour scans with patient IDs before we can test detection.
      </p>
      <p>
        <b>Segmentation.</b> We verified all 3,064 image–mask pairs and ran a
        128 × 128 U-Net on {smoke.slices} training slices for {smoke.epochs}{" "}
        epochs on CPU. This checked the pipeline only. Full training and
        held-out Dice and IoU measurements are pending.
      </p>
      <p>
        <a href="https://github.com/Anay1-Singh/TumorSight/blob/main/PROGRESS.md">
          Research log and sources ↗
        </a>
      </p>
      <p className="caution">
        Research prototype only. No clinical validation. Consult a doctor for
        medical decisions.
      </p>
    </div>
  );
}
