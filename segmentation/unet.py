"""Lightweight U-Net. Forward returns one logit per pixel."""
import torch
from torch import nn


def block(inputs, outputs):
    return nn.Sequential(
        nn.Conv2d(inputs, outputs, 3, padding=1, bias=False),
        nn.BatchNorm2d(outputs),
        nn.ReLU(inplace=True),
        nn.Conv2d(outputs, outputs, 3, padding=1, bias=False),
        nn.BatchNorm2d(outputs),
        nn.ReLU(inplace=True),
    )


class UNet(nn.Module):
    def __init__(self, base_channels=16):
        super().__init__()
        if base_channels < 1:
            raise ValueError("base_channels must be positive")
        widths = [base_channels * 2**i for i in range(5)]
        self.encoders = nn.ModuleList(
            block(a, b) for a, b in zip([1] + widths[:3], widths[:4])
        )
        self.pool = nn.MaxPool2d(2)
        self.bridge = block(widths[3], widths[4])
        self.up = nn.ModuleList(
            nn.ConvTranspose2d(2*w, w, 2, stride=2) for w in reversed(widths[:4])
        )
        self.decoders = nn.ModuleList(block(2*w, w) for w in reversed(widths[:4]))
        self.head = nn.Conv2d(base_channels, 1, 1)

    def forward(self, x):
        if x.ndim != 4 or x.size(1) != 1 or any(d % 16 for d in x.shape[-2:]):
            raise ValueError("Expected N×1×H×W with spatial dimensions divisible by 16")
        skips = []
        for encoder in self.encoders:
            x = encoder(x)
            skips.append(x)
            x = self.pool(x)
        x = self.bridge(x)
        for up, decoder, skip in zip(self.up, self.decoders, reversed(skips)):
            x = decoder(torch.cat([up(x), skip], dim=1))
        return self.head(x)
