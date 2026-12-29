import json
from pathlib import Path
import torch
from unet import UNet

torch.set_num_threads(2)
torch.manual_seed(42)
results = []
with torch.inference_mode():
    for width in (16, 8):
        model = (UNet() if width == 16 else UNet(width)).cpu().eval()
        shapes = []
        for n in (1, 4):
            x = torch.randn(n, 1, 128, 128, device="cpu")
            y = model(x)
            assert y.shape == x.shape and y.device.type == "cpu" and torch.isfinite(y).all()
            shapes.append(list(y.shape))
        results.append(dict(base_channels=width, output_shapes=shapes,
                            parameters=sum(p.numel() for p in model.parameters())))
record = json.dumps(dict(device="cpu", torch=torch.__version__, models=results), indent=2)
Path(__file__).with_name("shape_check.json").write_text(record)
print(record)
