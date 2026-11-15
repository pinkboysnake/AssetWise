export function createTradeMarkers(series) {
  let chart;
  let requestUpdate;
  let markers = [];

  function layout(from, to) {
    if (!chart) return [];
    const scale = chart.timeScale();
    const fontSize = chart.options().layout.fontSize;
    const arrowSize = Math.max(12, Math.min(30, scale.options().barSpacing));
    const offsets = new Map();
    const items = [];
    for (const marker of markers) {
      const index = scale.timeToIndex(marker.time);
      if (index === null || index < from || index > to) continue;
      const bar = series.dataByIndex(index);
      if (!bar || !Number.isFinite(bar.high) || !Number.isFinite(bar.low)) continue;
      const key = `${index}:${marker.position}`;
      const offset = offsets.get(key) || 4;
      const size = arrowSize * marker.size;
      const height = size + (marker.text ? fontSize + 4 : 0) + 4;
      offsets.set(key, offset + height);
      items.push({ marker, bar, offset, size, height, fontSize });
    }
    return items;
  }

  const renderer = {
    draw(target) {
      if (!chart) return;
      const range = chart.timeScale().getVisibleLogicalRange();
      if (!range) return;
      const items = layout(Math.floor(range.from), Math.ceil(range.to));
      const fontFamily = chart.options().layout.fontFamily;
      target.useMediaCoordinateSpace(({ context }) => {
        context.save();
        context.textAlign = "center";
        for (const { marker, bar, offset, size, fontSize } of items) {
          const below = marker.position === "belowBar";
          const direction = below ? 1 : -1;
          const x = chart.timeScale().timeToCoordinate(marker.time);
          const edge = series.priceToCoordinate(below ? bar.low : bar.high);
          if (x === null || edge === null) continue;
          const y = edge + direction * offset;
          const half = size / 2;
          context.fillStyle = marker.color;
          context.save();
          context.translate(x, y);
          context.scale(1, direction);
          if (marker.shape === "square") {
            context.fillRect(-half, 0, size, size);
          } else {
            context.beginPath();
            context.moveTo(0, 0);
            context.lineTo(-half, half);
            context.lineTo(-half / 2, half);
            context.lineTo(-half / 2, size);
            context.lineTo(half / 2, size);
            context.lineTo(half / 2, half);
            context.lineTo(half, half);
            context.closePath();
            context.fill();
          }
          context.restore();
          if (marker.text) {
            const weight = /^[bs](?:×\d+)?$/.test(marker.text) ? 700 : 400;
            context.font = `${weight} ${fontSize}px ${fontFamily}`;
            context.textBaseline = below ? "top" : "bottom";
            context.fillText(marker.text, x, y + direction * (size + 4));
          }
        }
        context.restore();
      });
    },
  };
  const views = [{ renderer: () => renderer }];
  const primitive = {
    attached(parameters) {
      chart = parameters.chart;
      requestUpdate = parameters.requestUpdate;
      requestUpdate();
    },
    detached() {
      chart = undefined;
      requestUpdate = undefined;
    },
    paneViews: () => views,
    autoscaleInfo(from, to) {
      const items = layout(from, to);
      if (!items.length) return null;
      const margins = { above: 0, below: 0 };
      for (const { marker, offset, height } of items) {
        const side = marker.position === "belowBar" ? "below" : "above";
        margins[side] = Math.max(margins[side], offset + height - 4);
      }
      return { priceRange: null, margins };
    },
  };
  series.attachPrimitive(primitive);
  return {
    setMarkers(value) {
      markers = value;
      requestUpdate?.();
    },
  };
}
