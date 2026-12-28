const fs = require("fs"),
  cp = require("child_process");
const url =
  "https://msd-for-monai.s3-us-west-2.amazonaws.com/Task01_BrainTumour.tar";
function get(a, size) {
  return cp.execFileSync(
    "curl.exe",
    [
      "-fsSL",
      "-r",
      a + "-" + (a + size - 1),
      "--max-filesize",
      String(size),
      url,
    ],
    { maxBuffer: size + 1000 },
  );
}
// MSD Task 01 release 2.0 archive. Check the tar member before fetching its data.
const offset = 7593721344;
const header = get(offset - 512, 512);
if (
  header.toString("ascii", 0, 100).split("\0")[0] !==
    "Task01_BrainTumour/labelsTr/BRATS_206.nii.gz" ||
  parseInt(header.toString("ascii", 124, 136), 8) !== 51943
)
  throw Error("Unexpected MSD archive layout");
fs.writeFileSync("label206.nii.gz", get(offset, 51943));
