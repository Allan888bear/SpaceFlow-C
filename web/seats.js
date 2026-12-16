// Presenter D. Seat D6 maps to zero-based row 3 and column 5.
export function geometry(id, venue) {
  const row = id.charCodeAt(0) - 'A'.charCodeAt(0);
  const column = Number(id.slice(1)) - 1;
  const x = venue.x[column];
  const y = venue.height + row * venue.step;
  const z = venue.z[row];
  return {
    eye: [x, y, z],
    distance: Math.hypot(x, y - venue.target, z),
    angle: Math.atan2(Math.abs(x), z) * 180 / Math.PI,
  };
}

// Pairs must be available in the same row and aisle section.
export function groups(seats, count, budget) {
  function available(seat) {
    return seat && seat.status === 'free' && seat.price <= budget;
  }

  const matches = [];
  for (let i = 0; i < seats.length; i++) {
    const seat = seats[i];
    if (!available(seat)) continue;
    if (count === 1) {
      matches.push([seat]);
      continue;
    }
    const next = seats[i + 1];
    if (available(next) && seat.segment === next.segment) {
      matches.push([seat, next]);
    }
  }
  return matches;
}

// Lower costs are better. For pairs, use the less favorable viewing values.
function costs(group, venue) {
  const views = group.map(seat => geometry(seat.id, venue));
  const distance = Math.max(...views.map(view => view.distance));
  const angle = Math.max(...views.map(view => view.angle));
  return [group[0].price, distance, angle];
}

function distanceBetween(a, b) {
  return Math.hypot(...a.map((value, i) => value - b[i]));
}

export function ranked(candidates, venue, weights) {
  if (!candidates.length) return [];
  const rows = candidates.map(group => costs(group, venue));

  // TOPSIS step 1. Normalize prices, distances, and angles.
  const scale = [];
  for (let i = 0; i < weights.length; i++) {
    const column = rows.map(row => row[i]);
    scale.push(weights[i] / (Math.hypot(...column) || 1));
  }
  const vectors = rows.map(row => row.map((value, i) => value * scale[i]));

  // Step 2. Find the best and worst values for each criterion.
  const best = [];
  const worst = [];
  for (let i = 0; i < weights.length; i++) {
    const column = vectors.map(row => row[i]);
    best.push(Math.min(...column));
    worst.push(Math.max(...column));
  }

  // Step 3. Favor proximity to the best and distance from the worst. Keep ties in seat order.
  const results = [];
  for (let i = 0; i < vectors.length; i++) {
    const nearBest = distanceBetween(vectors[i], best);
    const nearWorst = distanceBetween(vectors[i], worst);
    const score = nearWorst / (nearBest + nearWorst || 1);
    results.push({ group: candidates[i], score });
  }
  results.sort((a, b) => b.score - a.score);
  return results.map(result => result.group);
}

// AHP compares price to distance, price to angle, then distance to angle.
export function ahp([p, q, r]) {
  for (const ratio of [p, q, r]) {
    if (!Number.isFinite(ratio) || ratio <= 0) throw Error('Invalid pairwise ratio');
  }
  const matrix = [
    [1, p, q],
    [1 / p, 1, r],
    [1 / q, 1 / r, 1],
  ];
  const means = matrix.map(row => Math.cbrt(row[0] * row[1] * row[2]));
  const sum = means[0] + means[1] + means[2];
  const weights = means.map(value => value / sum);

  // The random consistency index for three criteria is 0.58.
  let total = 0;
  for (let i = 0; i < 3; i++) {
    let weightedSum = 0;
    for (let j = 0; j < 3; j++) weightedSum += matrix[i][j] * weights[j];
    total += weightedSum / weights[i];
  }
  const lambda = total / 3;
  const cr = Math.max(0, (lambda - 3) / (2 * 0.58));
  return { weights, cr };
}
