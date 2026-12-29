# navmesh: where can someone walk? Turns the triangles of a level into a map of flat polygons, then
# finds ways through it. Fast enough to build while a game runs.
#
#   import navmesh
#   let m = navmesh.build(verts, tris, navmesh.person(0.2)) or navmesh.empty()
#   for p in navmesh.path(m, 1.0, 0.0, 1.0, 9.0, 0.0, 4.0) { print(p.x, p.y, p.z) }
#
# verts holds x, y, z, x, y, z...; tris holds three corner numbers per triangle; y is up.
#
# The method is Recast's, by Mikko Mononen (github.com/recastnavigation, zlib licence): draw the
# triangles into a grid of small boxes, keep the tops with room to stand, split the floor into
# regions by how far each spot is from a wall, trace their outlines, and cut those into polygons.
# The finding part follows his Detour. Checked against navcat (MIT), a JavaScript version of both.

# Who will walk there, and how fine the grid is. Distances are in your level's own units.
struct NavWalker {
  cell: float,          # the side of a grid square: smaller is finer and slower
  cell_height: float,   # the height of a grid box
  height: float,        # room needed to stand
  radius: float,        # how far the middle stays from walls
  climb: float,         # the highest step
  slope: float,         # the steepest floor, in degrees
  edge_error: float,    # how far outlines may stray from the grid's, in squares
  edge_length: float,   # wall edges longer than this get split; 0.0 never splits
  small: int,           # islands with fewer squares than this are dropped
  merge: int            # regions smaller than this join a neighbour
}

struct NavMesh {
  x0: float, y0: float, z0: float, cell: float, cell_height: float, wide: int, deep: int, climb: float,
  verts: [float],       # x, y, z of each corner
  first: [int],         # polygon p has corners first[p] up to first[p + 1]
  corners: [int],       # corner numbers, going round each polygon
  beyond: [int],        # the polygon across the edge from this corner to the next, or -1 for a wall
  centre: [float],      # x, y, z of each polygon's middle
  column: [int],        # the floors in grid square s are column[s] up to column[s + 1]
  floor: [int],         # their heights, in boxes
  bucket_side: int, buckets_wide: int, buckets_deep: int,
  bucket: [int],        # polygons touching bucket b are bucket_list[bucket[b]] up to bucket[b + 1]
  bucket_list: [int]
}

# A person about 1.8 tall, on a grid of this fineness.
fn person(cell: float) -> NavWalker requires cell > 0.0 {
  NavWalker { cell: cell, cell_height: cell, height: 1.8, radius: 0.4, climb: 0.5, slope: 45.0, edge_error: 1.3, edge_length: 12.0, small: 64, merge: 400 }
}

fn empty() -> NavMesh {
  NavMesh { x0: 0.0, y0: 0.0, z0: 0.0, cell: 1.0, cell_height: 1.0, wide: 0, deep: 0, climb: 0.0, verts: [], first: [0], corners: [], beyond: [], centre: [], column: [0], floor: [], bucket_side: 1, buckets_wide: 0, buckets_deep: 0, bucket: [0], bucket_list: [] }
}

fn count(m: NavMesh) -> int { len(m.first) - 1 }

fn larger(a: int, b: int) -> int { if a > b { a } else { b } }
fn smaller(a: int, b: int) -> int { if a < b { a } else { b } }
fn limit(x: int, lo: int, hi: int) -> int { if x < lo { lo } else if x > hi { hi } else { x } }
fn size(x: int) -> int { if x < 0 { 0 - x } else { x } }
fn whole_up(x: float) -> int { 0 - floor(0.0 - x) }

# ---- 1. triangles into boxes ----

# Solid boxes: each grid square has a chain of spans, lowest first.
struct NavSolid { wide: int, deep: int, head: [int], lo: [int], hi: [int], walk: [bool], above: [int] }
struct NavSplit { left: int, right: int }

# Cuts a polygon (x, y, z per corner) at a line across axis 0 or 2: the part before it, and the part
# after. n and the results count numbers, three to a corner.
fn cut(from: [float], n: int, before: [float], after: [float], at: float, axis: int) -> NavSplit <fails> {
  if n == 0 { return NavSplit { left: 0, right: 0 } }
  var a = 0
  var b = 0
  var xj = from[n - 3]
  var yj = from[n - 2]
  var zj = from[n - 1]
  var dj = at - (if axis == 0 { xj } else { zj })
  var i = 0
  while i < n {
    let x = from[i]
    let y = from[i + 1]
    let z = from[i + 2]
    i += 3
    let di = at - (if axis == 0 { x } else { z })
    if (di >= 0.0) != (dj >= 0.0) {
      let s = dj / (dj - di)
      let xs = xj + (x - xj) * s
      let ys = yj + (y - yj) * s
      let zs = zj + (z - zj) * s
      before[a] = xs; before[a + 1] = ys; before[a + 2] = zs
      after[b] = xs; after[b + 1] = ys; after[b + 2] = zs
      a += 3
      b += 3
      if di > 0.0 { before[a] = x; before[a + 1] = y; before[a + 2] = z; a += 3 }
      else if di < 0.0 { after[b] = x; after[b + 1] = y; after[b + 2] = z; b += 3 }
    } else {
      if di >= 0.0 { before[a] = x; before[a + 1] = y; before[a + 2] = z; a += 3 }
      if di <= 0.0 { after[b] = x; after[b + 1] = y; after[b + 2] = z; b += 3 }
    }
    xj = x
    yj = y
    zj = z
    dj = di
  }
  NavSplit { left: a, right: b }
}

# Adds a solid stretch to a square, joining any it touches.
fn add_span(s: NavSolid, at: int, low: int, high: int, walkable: bool, climb: int) <fails> {
  var lo = low
  var hi = high
  var walk = walkable
  var prev = -1
  var free = -1                  # a span this one replaces
  var k = s.head[at]
  while k >= 0 {
    if s.lo[k] > hi { break }
    let up = s.above[k]
    if s.hi[k] < lo { prev = k }
    else {
      if s.lo[k] < lo { lo = s.lo[k] }
      if s.hi[k] > hi { hi = s.hi[k] }
      if hi - s.hi[k] <= climb { walk = walk || s.walk[k] }
      if prev >= 0 { s.above[prev] = up } else { s.head[at] = up }
      free = k
    }
    k = up
  }
  let up = if prev >= 0 { s.above[prev] } else { s.head[at] }
  if free >= 0 { s.lo[free] = lo; s.hi[free] = hi; s.walk[free] = walk; s.above[free] = up }
  else { free = len(s.lo); push(s.lo, lo); push(s.hi, hi); push(s.walk, walk); push(s.above, up) }
  if prev >= 0 { s.above[prev] = free } else { s.head[at] = free }
}

fn draw(verts: [float], tris: [int], w: NavWalker, x0: float, y0: float, z0: float, tall: float, wide: int, deep: int, climb: int) -> NavSolid <fails> {
  let s = NavSolid { wide: wide, deep: deep, head: array(wide * deep, -1), lo: [], hi: [], walk: [], above: [] }
  let steep = cos(w.slope / 180.0 * 3.141592653589793)
  let per = 1.0 / w.cell
  let per_up = 1.0 / w.cell_height
  var rest = array(36, 0.0)
  var spare = array(36, 0.0)
  var row = array(36, 0.0)
  var spare_row = array(36, 0.0)
  let square = array(36, 0.0)
  for t in 0..len(tris) / 3 {
    let a = tris[t * 3] * 3
    let b = tris[t * 3 + 1] * 3
    let c = tris[t * 3 + 2] * 3
    let ax = verts[a]
    let ay = verts[a + 1]
    let az = verts[a + 2]
    let bx = verts[b]
    let by = verts[b + 1]
    let bz = verts[b + 2]
    let cx = verts[c]
    let cy = verts[c + 1]
    let cz = verts[c + 2]
    # which way it faces
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay)
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    let long = sqrt(nx * nx + ny * ny + nz * nz)
    let walk = long > 0.0 && ny / long > steep
    rest[0] = ax; rest[1] = ay; rest[2] = az
    rest[3] = bx; rest[4] = by; rest[5] = bz
    rest[6] = cx; rest[7] = cy; rest[8] = cz
    let from = limit(floor((min(min(az, bz), cz) - z0) * per), -1, deep - 1)
    let to = limit(floor((max(max(az, bz), cz) - z0) * per), 0, deep - 1)
    var n = 9
    for z in from..to + 1 {
      let two = cut(rest, n, row, spare, z0 + float(z) * w.cell + w.cell, 2)
      let swap = rest
      rest = spare
      spare = swap
      n = two.right
      if two.left < 9 || z < 0 { continue }
      var left = row[0]
      var right = row[0]
      for i in 1..two.left / 3 { let x = row[i * 3]; if x < left { left = x }; if x > right { right = x } }
      let x_from = floor((left - x0) * per)
      let x_to = floor((right - x0) * per)
      if x_to < 0 || x_from >= wide { continue }
      var in_row = two.left
      for x in limit(x_from, -1, wide - 1)..limit(x_to, 0, wide - 1) + 1 {
        let parts = cut(row, in_row, square, spare_row, x0 + float(x) * w.cell + w.cell, 0)
        let swap_row = row
        row = spare_row
        spare_row = swap_row
        in_row = parts.right
        if parts.left < 9 || x < 0 { continue }
        var low = square[1]
        var high = square[1]
        for i in 1..parts.left / 3 { let y = square[i * 3 + 1]; if y < low { low = y }; if y > high { high = y } }
        low = max(low - y0, 0.0)
        high = min(high - y0, tall)
        let bottom = floor(low * per_up)
        add_span(s, x + z * wide, bottom, larger(whole_up(high * per_up), bottom + 1), walk, climb)
      }
    }
  }
  s
}

fn far_up() -> int { 1000000000 }

# The top of span k and the bottom of the one above it.
fn ceiling(s: NavSolid, k: int) -> int <fails> { let up = s.above[k]; if up >= 0 { s.lo[up] } else { far_up() } }

# Drops the tops nobody can stand on.
fn clear_tops(s: NavSolid, tall: int, climb: int) <fails> {
  # a low obstacle on a floor can be stepped onto
  for at in 0..len(s.head) {
    var before = -1
    var before_walk = false
    var k = s.head[at]
    while k >= 0 {
      let walk = s.walk[k]
      if !walk && before_walk && s.hi[k] - s.hi[before] <= climb { s.walk[k] = true }
      before_walk = walk
      before = k
      k = s.above[k]
    }
  }
  # beside a drop, or on ground that is too steep
  for z in 0..s.deep { for x in 0..s.wide {
    var k = s.head[x + z * s.wide]
    while k >= 0 {
      if s.walk[k] && beside_drop(s, k, x, z, tall, climb) { s.walk[k] = false }
      k = s.above[k]
    }
  } }
  # no room to stand
  for k in 0..len(s.lo) { if ceiling(s, k) - s.hi[k] < tall { s.walk[k] = false } }
}

fn beside_drop(s: NavSolid, k: int, x: int, z: int, tall: int, climb: int) -> bool <fails> {
  let ground = s.hi[k]
  let roof = ceiling(s, k)
  var low = ground
  var high = ground
  for dir in 0..4 {
    let nx = x + (if dir == 0 { -1 } else if dir == 2 { 1 } else { 0 })
    let nz = z + (if dir == 1 { 1 } else if dir == 3 { -1 } else { 0 })
    if nx < 0 || nz < 0 || nx >= s.wide || nz >= s.deep { return true }
    var j = s.head[nx + nz * s.wide]
    let gap = if j >= 0 { s.lo[j] } else { far_up() }
    if smaller(roof, gap) - ground >= tall { return true }
    while j >= 0 {
      let other = s.hi[j]
      if smaller(roof, ceiling(s, j)) - larger(ground, other) >= tall {
        if other - ground < 0 - climb { return true }
        if other - ground <= climb { low = smaller(low, other); high = larger(high, other) }
      }
      j = s.above[j]
    }
  }
  high - low > climb
}

# ---- 2. the open floor ----

# Every top with room to stand, and the one you reach by stepping left, down, right or up (dir 0 to 3).
struct NavOpen { wide: int, deep: int, column: [int], y: [int], walk: [bool], step: [int] }

fn open_floor(s: NavSolid, tall: int, climb: int) -> NavOpen <fails> {
  let column = [0]
  let y: [int] = []
  let gap: [int] = []
  for at in 0..len(s.head) {
    var k = s.head[at]
    while k >= 0 {
      if s.walk[k] { push(y, s.hi[k]); push(gap, ceiling(s, k) - s.hi[k]) }
      k = s.above[k]
    }
    push(column, len(y))
  }
  let step = array(len(y) * 4, -1)
  for z in 0..s.deep { for x in 0..s.wide {
    let at = x + z * s.wide
    for i in column[at]..column[at + 1] {
      let yi = y[i]
      let roof = yi + gap[i]
      for dir in 0..4 {
        let nx = x + (if dir == 0 { -1 } else if dir == 2 { 1 } else { 0 })
        let nz = z + (if dir == 1 { 1 } else if dir == 3 { -1 } else { 0 })
        if nx < 0 || nz < 0 || nx >= s.wide || nz >= s.deep { continue }
        let to = nx + nz * s.wide
        for j in column[to]..column[to + 1] {
          let yj = y[j]
          if smaller(roof, yj + gap[j]) - larger(yi, yj) >= tall && size(yj - yi) <= climb { step[i * 4 + dir] = j; break }
        }
      }
    }
  } }
  NavOpen { wide: s.wide, deep: s.deep, column: column, y: y, walk: array(len(y), true), step: step }
}

# How far each spot is from a wall, about twice the number of squares (3 for a diagonal step).
fn distances(o: NavOpen) -> [int] <fails> {
  let n = len(o.y)
  let d = array(n, 65535)
  for i in 0..n {
    let walk = o.walk[i]
    for dir in 0..4 {
      let j = o.step[i * 4 + dir]
      if j < 0 || o.walk[j] != walk { d[i] = 0; break }
    }
  }
  for i in 0..n { d[i] = nearer(o.step, d, i, 0, 3, nearer(o.step, d, i, 3, 2, d[i])) }
  for k in 0..n { let i = n - 1 - k; d[i] = nearer(o.step, d, i, 2, 1, nearer(o.step, d, i, 1, 0, d[i])) }
  d
}
# The least of best, one step in dir, and that step with one more to the side.
fn nearer(step: [int], d: [int], i: int, dir: int, side: int, best: int) -> int <fails> {
  let j = step[i * 4 + dir]
  if j < 0 { return best }
  let one = smaller(best, d[j] + 2)
  let k = step[j * 4 + side]
  if k < 0 { one } else { smaller(one, d[k] + 3) }
}

fn blur(o: NavOpen, d: [int]) -> [int] <fails> {
  let out = array(len(d), 0)
  for i in 0..len(d) {
    let here = d[i]
    if here <= 2 { out[i] = here; continue }
    var sum = here
    for dir in 0..4 {
      let j = o.step[i * 4 + dir]
      if j < 0 { sum += here * 2; continue }
      let k = o.step[j * 4 + (dir + 1) % 4]
      sum += d[j] + (if k < 0 { here } else { d[k] })
    }
    out[i] = (sum + 5) / 9
  }
  out
}

# ---- 3. regions ----

# Water rises from the deepest spots: each pool that appears is a region, and grows until it meets another.
fn regions(o: NavOpen, sharp: [int], small: int, merge: int) -> [int] <fails> {
  let d = blur(o, sharp)
  let n = len(d)
  let region = array(n, 0)
  let from = array(n, 0)
  let work = array(n + 1, 0)
  var deepest = 0
  for x in sharp { if x > deepest { deepest = x } }
  var level = (deepest + 1) / 2 * 2
  var pools = 1
  var now: [int] = []
  var sorted: [[int]] = []
  var turn = 7
  while level > 0 {
    level = larger(level - 2, 0)
    turn = (turn + 1) % 8
    if turn == 0 {
      # the spots of the next eight levels
      sorted = [[], [], [], [], [], [], [], []]
      for i in 0..n {
        if o.walk[i] && region[i] == 0 {
          let k = level / 2 - d[i] / 2
          if k < 8 { push(sorted[larger(k, 0)], i) }
        }
      }
      now = sorted[0]
    } else {
      let next = sorted[turn]
      for i in now { if i >= 0 && region[i] == 0 { push(next, i) } }
      now = next
    }
    grow(o, region, from, now, work, if level > 0 { 8 } else { 1000000000 })
    for i in now { if i >= 0 && region[i] == 0 { if flood(o, d, region, from, work, i, level, pools) { pools += 1 } } }
  }
  let left: [int] = []
  for i in 0..n { if region[i] == 0 && o.walk[i] { push(left, i) } }
  grow(o, region, from, left, work, 1000000000)
  tidy(o, region, pools + 1, small, merge)
  region
}

# Lets regions spread into the spots of `spots`, one step per round. Those that joined one become -1.
fn grow(o: NavOpen, region: [int], from: [int], spots: [int], work: [int], rounds: int) <fails> {
  let n = len(spots)
  # the first `left` entries of `todo` are the places in `spots` still without a region
  let todo: [int] = []
  for k in 0..n { let i = spots[k]; if i >= 0 { if region[i] != 0 { spots[k] = -1 } else { push(todo, k) } } }
  let new_region = array(len(todo), 0)
  let new_from = array(len(todo), 0)
  var left = len(todo)
  for round in 0..rounds {
    var joined = 0
    var kept = 0
    for t in 0..left {
      let k = todo[t]
      let i = spots[k]
      var r = 0
      var best = 65535
      for dir in 0..4 {
        let j = o.step[i * 4 + dir]
        if j < 0 { continue }
        if region[j] > 0 && from[j] + 2 < best { r = region[j]; best = from[j] + 2 }
      }
      if r > 0 { spots[k] = -1; work[joined] = i; new_region[joined] = r; new_from[joined] = best; joined += 1 }
      else { todo[kept] = k; kept += 1 }
    }
    for t in 0..joined { let i = work[t]; region[i] = new_region[t]; from[i] = new_from[t] }
    left = kept
    if joined == 0 || left == 0 { break }
  }
}

fn flood(o: NavOpen, d: [int], region: [int], from: [int], work: [int], start: int, level: int, r: int) -> bool <fails> {
  let shallow = larger(level - 2, 0)
  work[0] = start
  var n = 1
  region[start] = r
  from[start] = 0
  var filled = 0
  while n > 0 {
    n -= 1
    let i = work[n]
    if touches_other(o, region, i, r) { region[i] = 0; continue }
    filled += 1
    for dir in 0..4 {
      let j = o.step[i * 4 + dir]
      if j < 0 { continue }
      if o.walk[j] && region[j] == 0 && d[j] >= shallow { region[j] = r; from[j] = 0; work[n] = j; n += 1 }
    }
  }
  filled > 0
}
fn touches_other(o: NavOpen, region: [int], i: int, r: int) -> bool <fails> {
  for dir in 0..4 {
    let j = o.step[i * 4 + dir]
    if j < 0 { continue }
    if !o.walk[j] { continue }
    if region[j] != 0 && region[j] != r { return true }
    let k = o.step[j * 4 + (dir + 1) % 4]
    if k < 0 { continue }
    if o.walk[k] && region[k] != 0 && region[k] != r { return true }
  }
  false
}

struct NavRegion { squares: int, id: int, seen: bool, stacked: bool, around: [int], stories: [int] }   # around: the regions met going round it

# Drops small islands, joins small regions to a neighbour, and numbers what is left 1, 2, 3...
fn tidy(o: NavOpen, region: [int], n: int, small: int, merge: int) <fails> {
  let rs: [NavRegion] = []
  for i in 0..n { push(rs, NavRegion { squares: 0, id: i, seen: false, stacked: false, around: [], stories: [] }) }
  for at in 0..o.wide * o.deep {
    let a = o.column[at]
    let b = o.column[at + 1]
    for i in a..b {
      let r = region[i]
      if r == 0 { continue }
      rs[r].squares += 1
      if b - a > 1 {
        for j in a..b {
          if j == i || region[j] == 0 { continue }
          if region[j] == r { rs[r].stacked = true }
          add_once(rs[r].stories, region[j])
        }
      }
      if len(rs[r].around) == 0 {
        for dir in 0..4 { if across(o, region, i, dir) != r { rs[r].around = walk_round(o, region, i, dir); break } }
      }
    }
  }
  # islands: regions joined to each other, together too small
  for i in 1..n {
    if rs[i].seen || rs[i].squares == 0 { continue }
    let island = [i]
    var k = 0
    var total = 0
    rs[i].seen = true
    while k < len(island) {
      let r = island[k]
      k += 1
      total += rs[r].squares
      for j in rs[r].around { if j > 0 && !rs[j].seen { rs[j].seen = true; push(island, j) } }
    }
    if total < small { for r in island { rs[r].squares = 0; rs[r].id = 0 } }
  }
  var merged = true
  while merged {
    merged = false
    for i in 0..n {
      let r = rs[i]
      if r.id == 0 || r.stacked || r.squares == 0 { continue }
      if r.squares > merge && holds(r.around, 0) { continue }
      var least = 268435455
      var into = r.id
      for j in r.around {
        let other = rs[j]
        if other.id == 0 || other.stacked { continue }
        if other.squares < least && can_join(r, other) && can_join(other, r) { least = other.squares; into = other.id }
      }
      if into != r.id && join_regions(rs, into, i) {
        let old = r.id
        for j in 0..n {
          if rs[j].id == 0 { continue }
          if rs[j].id == old { rs[j].id = into }
          rename(rs, j, old, into)
        }
        merged = true
      }
    }
  }
  let number = array(n, 0)
  var used = 0
  for i in 0..n {
    let id = rs[i].id
    if id == 0 { continue }
    if number[id] == 0 { used += 1; number[id] = used }
  }
  for i in 0..len(region) { let id = rs[region[i]].id; region[i] = if id == 0 { 0 } else { number[id] } }
}

fn holds(xs: [int], x: int) -> bool { for y in xs { if x == y { return true } }; false }
fn add_once(xs: [int], x: int) { if !holds(xs, x) { push(xs, x) } }

fn can_join(a: NavRegion, b: NavRegion) -> bool {
  var edges = 0
  for r in a.around { if r == b.id { edges += 1 } }
  edges <= 1 && !holds(a.stories, b.id)
}

fn join_regions(rs: [NavRegion], a: int, b: int) -> bool <fails> {
  let one = rs[a].around
  let two = rs[b].around
  let i = place(one, rs[b].id)
  let j = place(two, rs[a].id)
  if i < 0 || j < 0 { return false }
  let both: [int] = []
  for k in 0..len(one) - 1 { push(both, one[(i + 1 + k) % len(one)]) }
  for k in 0..len(two) - 1 { push(both, two[(j + 1 + k) % len(two)]) }
  rs[a].around = no_repeats(both)
  for r in rs[b].stories { add_once(rs[a].stories, r) }
  rs[a].squares += rs[b].squares
  rs[b].squares = 0
  rs[b].around = []
  true
}
fn place(xs: [int], x: int) -> int <fails> { for i in 0..len(xs) { if xs[i] == x { return i } }; -1 }

# Drops entries equal to the next one, going round.
fn no_repeats(xs: [int]) -> [int] <fails> {
  let out: [int] = []
  for x in xs { if len(out) == 0 || out[len(out) - 1] != x { push(out, x) } }
  if len(out) > 1 && out[0] == out[len(out) - 1] { let gone = pop(out) }
  out
}

fn rename(rs: [NavRegion], j: int, old: int, new: int) <fails> {
  var changed = false
  let around = rs[j].around
  for i in 0..len(around) { if around[i] == old { around[i] = new; changed = true } }
  let stories = rs[j].stories
  for i in 0..len(stories) { if stories[i] == old { stories[i] = new } }
  if changed { rs[j].around = no_repeats(around) }
}

# The region one step in dir, 0 for none.
fn across(o: NavOpen, region: [int], i: int, dir: int) -> int <fails> { let j = o.step[i * 4 + dir]; if j < 0 { 0 } else { region[j] } }

fn walk_round(o: NavOpen, region: [int], start: int, start_dir: int) -> [int] <fails> {
  let r = region[start]
  var i = start
  var dir = start_dir
  var last = across(o, region, i, dir)
  let out = [last]
  for turn in 0..1000000000 {
    let other = across(o, region, i, dir)
    if other != r {
      if other != last { last = other; push(out, other) }
      dir = (dir + 1) % 4
    } else {
      i = o.step[i * 4 + dir]
      dir = (dir + 3) % 4
    }
    if i == start && dir == start_dir { break }
  }
  no_repeats(out)
}

# ---- 4. outlines ----

struct NavOutline { region: int, points: [int] }      # x, y, z of each corner, in squares and boxes

fn outlines(o: NavOpen, region: [int], error: float, longest: float) -> [NavOutline] <fails> {
  let n = len(region)
  let edge = array(n * 4, false)
  for i in 0..n { if region[i] > 0 { for dir in 0..4 { edge[i * 4 + dir] = across(o, region, i, dir) != region[i] } } }
  let all: [NavOutline] = []
  for z in 0..o.deep { for x in 0..o.wide {
    let at = x + z * o.wide
    for i in o.column[at]..o.column[at + 1] {
      let e = edge[i * 4]
      if e == edge[i * 4 + 1] && e == edge[i * 4 + 2] && e == edge[i * 4 + 3] {
        # inside, or a single square on its own
        if e { for dir in 0..4 { edge[i * 4 + dir] = false } }
        continue
      }
      let points = simplify(trace(o, region, edge, i, x, z), error, longest)
      if len(points) >= 9 { push(all, NavOutline { region: region[i], points: points }) }
    }
  } }
  join_holes(all)
  all
}

# Goes round a region's edge: x, y, z of each corner, and the region beyond (0 for a wall, -1 for floor too near one).
fn trace(o: NavOpen, region: [int], edge: [bool], start: int, start_x: int, start_z: int) -> [int] <fails> {
  var dir = 0
  for k in 0..4 { if edge[start * 4 + k] { dir = k; break } }
  let start_dir = dir
  let out: [int] = []
  var i = start
  var x = start_x
  var z = start_z
  for turn in 0..1000000000 {
    if edge[i * 4 + dir] {
      push(out, if dir == 1 || dir == 2 { x + 1 } else { x })
      push(out, corner_height(o, i, dir))
      push(out, if dir == 0 || dir == 1 { z + 1 } else { z })
      let j = o.step[i * 4 + dir]
      push(out, if j < 0 { 0 } else if o.walk[j] { region[j] } else { -1 })
      edge[i * 4 + dir] = false
      dir = (dir + 1) % 4
    } else {
      i = o.step[i * 4 + dir]
      if i < 0 { fail }
      if dir == 0 { x -= 1 } else if dir == 1 { z += 1 } else if dir == 2 { x += 1 } else { z -= 1 }
      dir = (dir + 3) % 4
    }
    if i == start && dir == start_dir { break }
  }
  out
}

# The highest of the four squares that meet at a corner.
fn corner_height(o: NavOpen, i: int, dir: int) -> int <fails> {
  let side = (dir + 1) % 4
  var y = o.y[i]
  let a = o.step[i * 4 + dir]
  if a >= 0 { y = larger(y, o.y[a]); let b = o.step[a * 4 + side]; if b >= 0 { y = larger(y, o.y[b]) } }
  let c = o.step[i * 4 + side]
  if c >= 0 { y = larger(y, o.y[c]); let b = o.step[c * 4 + dir]; if b >= 0 { y = larger(y, o.y[b]) } }
  y
}

# How far a point is from a line between two others, squared.
fn off_line(x: float, z: float, px: float, pz: float, qx: float, qz: float) -> float {
  let dx = qx - px
  let dz = qz - pz
  let d = dx * dx + dz * dz
  var t = dx * (x - px) + dz * (z - pz)
  if d > 0.0 { t = t / d }
  if t < 0.0 { t = 0.0 } else if t > 1.0 { t = 1.0 }
  let ex = px + t * dx - x
  let ez = pz + t * dz - z
  ex * ex + ez * ez
}

# Keeps as few corners as it can without straying more than `error` from the traced ones.
fn simplify(raw: [int], error: float, longest: float) -> [int] <fails> {
  let n = len(raw) / 4
  var keep: [int] = []           # places in raw, in order round the outline
  for i in 0..n { if raw[i * 4 + 3] != raw[(i + 1) % n * 4 + 3] { push(keep, i) } }
  var other = false
  for i in 0..n { if raw[i * 4 + 3] > 0 { other = true; break } }
  if !other || len(keep) == 0 {
    # no neighbours: start from two opposite corners
    var a = 0
    var b = 0
    for i in 0..n {
      let x = raw[i * 4]
      let z = raw[i * 4 + 2]
      if x < raw[a * 4] || (x == raw[a * 4] && z < raw[a * 4 + 2]) { a = i }
      if x > raw[b * 4] || (x == raw[b * 4] && z > raw[b * 4 + 2]) { b = i }
    }
    keep = [a, b]
  }
  var i = 0
  while i < len(keep) {
    let a = keep[i]
    let b = keep[(i + 1) % len(keep)]
    # always measured in the same direction, so both sides of a shared edge agree
    let forward = onward(raw, a, b)
    let p = if forward { a } else { b }
    let q = if forward { b } else { a }
    let by = if forward { 1 } else { n - 1 }
    var k = (p + by) % n
    var worst = 0.0
    var at = -1
    if raw[k * 4 + 3] <= 0 {
      let px = float(raw[p * 4])
      let pz = float(raw[p * 4 + 2])
      let qx = float(raw[q * 4])
      let qz = float(raw[q * 4 + 2])
      while k != q {
        let d = off_line(float(raw[k * 4]), float(raw[k * 4 + 2]), px, pz, qx, qz)
        if d > worst { worst = d; at = k }
        k = (k + by) % n
      }
    }
    if at >= 0 && worst > error * error { insert(keep, i + 1, at) } else { i += 1 }
  }
  if longest > 0.0 {
    i = 0
    while i < len(keep) {
      let a = keep[i]
      let b = keep[(i + 1) % len(keep)]
      var at = -1
      if raw[(a + 1) % n * 4 + 3] <= 0 {
        let dx = float(raw[b * 4] - raw[a * 4])
        let dz = float(raw[b * 4 + 2] - raw[a * 4 + 2])
        if dx * dx + dz * dz > longest * longest {
          let steps = if b < a { b + n - a } else { b - a }
          if steps > 1 { at = (a + (if onward(raw, a, b) { steps / 2 } else { (steps + 1) / 2 })) % n }
        }
      }
      if at >= 0 { insert(keep, i + 1, at) } else { i += 1 }
    }
  }
  # corners in the same place as the next would confuse the cutting
  let out: [int] = []
  for k in 0..len(keep) {
    let a = keep[k]
    let b = keep[(k + 1) % len(keep)]
    if raw[a * 4] == raw[b * 4] && raw[a * 4 + 2] == raw[b * 4 + 2] { continue }
    push(out, raw[a * 4])
    push(out, raw[a * 4 + 1])
    push(out, raw[a * 4 + 2])
  }
  out
}
fn onward(raw: [int], a: int, b: int) -> bool <fails> { raw[b * 4] > raw[a * 4] || (raw[b * 4] == raw[a * 4] && raw[b * 4 + 2] > raw[a * 4 + 2]) }
fn insert(xs: [int], at: int, x: int) <fails> {
  push(xs, x)
  var i = len(xs) - 1
  while i > at { xs[i] = xs[i - 1]; i -= 1 }
  xs[at] = x
}

# Twice the area of a triangle seen from above; the sign says which way it turns.
fn turn(ps: [int], a: int, b: int, c: int) -> int <fails> {
  (ps[b * 3] - ps[a * 3]) * (ps[c * 3 + 2] - ps[a * 3 + 2]) - (ps[c * 3] - ps[a * 3]) * (ps[b * 3 + 2] - ps[a * 3 + 2])
}
fn turn_at(ax: int, az: int, bx: int, bz: int, cx: int, cz: int) -> int { (bx - ax) * (cz - az) - (cx - ax) * (bz - az) }

fn between(ax: int, az: int, bx: int, bz: int, cx: int, cz: int) -> bool {
  if ax != bx { (ax <= cx && cx <= bx) || (ax >= cx && cx >= bx) } else { (az <= cz && cz <= bz) || (az >= cz && cz >= bz) }
}
# Do ab and cd cross or touch? With `loose`, only a real crossing counts.
fn crosses(ax: int, az: int, bx: int, bz: int, cx: int, cz: int, dx: int, dz: int, loose: bool) -> bool {
  let abc = turn_at(ax, az, bx, bz, cx, cz)
  let abd = turn_at(ax, az, bx, bz, dx, dz)
  let cda = turn_at(cx, cz, dx, dz, ax, az)
  let cdb = turn_at(cx, cz, dx, dz, bx, bz)
  if abc != 0 && abd != 0 && cda != 0 && cdb != 0 { return (abc < 0) != (abd < 0) && (cda < 0) != (cdb < 0) }
  if loose { return false }
  (abc == 0 && between(ax, az, bx, bz, cx, cz)) || (abd == 0 && between(ax, az, bx, bz, dx, dz)) || (cda == 0 && between(cx, cz, dx, dz, ax, az)) || (cdb == 0 && between(cx, cz, dx, dz, bx, bz))
}

# An outline that goes the other way round is a hole: join it to its region's outer one by a cut.
fn join_holes(all: [NavOutline]) <fails> {
  let holes: [int] = []
  for h in 0..len(all) {
    let ps = all[h].points
    let n = len(ps) / 3
    var area = 0
    var j = n - 1
    for i in 0..n { area += ps[i * 3] * ps[j * 3 + 2] - ps[j * 3] * ps[i * 3 + 2]; j = i }
    if area < -1 { push(holes, h) }
  }
  if len(holes) == 0 { return }
  let is_hole = array(len(all), false)
  for h in holes { is_hole[h] = true }
  for r in 0..len(all) {
    if is_hole[r] { continue }
    # this region's holes, from left to right
    let mine: [int] = []
    let leftmost: [int] = []
    for h in holes {
      if all[h].region != all[r].region { continue }
      let ps = all[h].points
      var a = 0
      for i in 1..len(ps) / 3 { if ps[i * 3] < ps[a * 3] || (ps[i * 3] == ps[a * 3] && ps[i * 3 + 2] < ps[a * 3 + 2]) { a = i } }
      var at = len(mine)
      while at > 0 {
        let other = all[mine[at - 1]].points
        let b = leftmost[at - 1]
        if other[b * 3] < ps[a * 3] || (other[b * 3] == ps[a * 3] && other[b * 3 + 2] <= ps[a * 3 + 2]) { break }
        at -= 1
      }
      insert(mine, at, h)
      insert(leftmost, at, a)
    }
    for k in 0..len(mine) { join_hole(all, r, mine, k, leftmost[k]) }
  }
}

fn join_hole(all: [NavOutline], r: int, mine: [int], k: int, first: int) <fails> {
  let hole = all[mine[k]].points
  let outer = all[r].points
  let n = len(hole) / 3
  let m = len(outer) / 3
  for go in 0..n {
    let c = (first + go) % n
    let cx = hole[c * 3]
    let cz = hole[c * 3 + 2]
    # the nearest corner it can see
    var best = -1
    var best_d = 0
    for i in 0..m {
      let dx = outer[i * 3] - cx
      let dz = outer[i * 3 + 2] - cz
      let d = dx * dx + dz * dz
      if best >= 0 && d >= best_d { continue }
      if !faces(outer, i, m, cx, cz) || blocked(outer, i, outer[i * 3], outer[i * 3 + 2], cx, cz) { continue }
      var clear = true
      for h in k..len(mine) { if blocked(all[mine[h]].points, -1, outer[i * 3], outer[i * 3 + 2], cx, cz) { clear = false; break } }
      if clear { best = i; best_d = d }
    }
    if best < 0 { continue }
    let joined: [int] = []
    for i in 0..m + 1 { for part in 0..3 { push(joined, outer[(best + i) % m * 3 + part]) } }
    for i in 0..n + 1 { for part in 0..3 { push(joined, hole[(c + i) % n * 3 + part]) } }
    all[r].points = joined
    all[mine[k]].points = []
    return
  }
}
# Is (x, z) on the inner side of corner i?
fn faces(ps: [int], i: int, n: int, x: int, z: int) -> bool <fails> {
  let a = (i + n - 1) % n
  let b = (i + 1) % n
  let ix = ps[i * 3]
  let iz = ps[i * 3 + 2]
  let ax = ps[a * 3]
  let az = ps[a * 3 + 2]
  let bx = ps[b * 3]
  let bz = ps[b * 3 + 2]
  if turn_at(ax, az, ix, iz, bx, bz) <= 0 { turn_at(ix, iz, x, z, ax, az) < 0 && turn_at(x, z, ix, iz, bx, bz) < 0 }
  else { !(turn_at(ix, iz, x, z, bx, bz) <= 0 && turn_at(x, z, ix, iz, ax, az) <= 0) }
}
fn blocked(ps: [int], skip: int, px: int, pz: int, qx: int, qz: int) -> bool <fails> {
  let n = len(ps) / 3
  for k in 0..n {
    let j = if k + 1 < n { k + 1 } else { 0 }
    if skip == k || skip == j { continue }
    let ax = ps[k * 3]
    let az = ps[k * 3 + 2]
    let bx = ps[j * 3]
    let bz = ps[j * 3 + 2]
    if (px == ax && pz == az) || (qx == ax && qz == az) || (px == bx && pz == bz) || (qx == bx && qz == bz) { continue }
    if crosses(px, pz, qx, qz, ax, az, bx, bz, false) { return true }
  }
  false
}

# ---- 5. polygons ----

# Can corners i and j (places in `left`) be joined inside the outline?
fn joins(ps: [int], left: [int], n: int, i: int, j: int, loose: bool) -> bool <fails> {
  let a = left[i]
  let b = left[j]
  let next = left[if i + 1 < n { i + 1 } else { 0 }]
  let prev = left[if i > 0 { i - 1 } else { n - 1 }]
  if turn(ps, prev, a, next) <= 0 {
    let one = turn(ps, a, b, prev)
    let two = turn(ps, b, a, next)
    if one > 0 || two > 0 { return false }
    if !loose && (one == 0 || two == 0) { return false }
  } else if turn(ps, a, b, next) <= 0 && turn(ps, b, a, prev) <= 0 { return false }
  let ax = ps[a * 3]
  let az = ps[a * 3 + 2]
  let bx = ps[b * 3]
  let bz = ps[b * 3 + 2]
  for k in 0..n {
    let l = if k + 1 < n { k + 1 } else { 0 }
    if k == i || l == i || k == j || l == j { continue }
    let c = left[k]
    let d = left[l]
    let cx = ps[c * 3]
    let cz = ps[c * 3 + 2]
    let dx = ps[d * 3]
    let dz = ps[d * 3 + 2]
    if (ax == cx && az == cz) || (bx == cx && bz == cz) || (ax == dx && az == dz) || (bx == dx && bz == dz) { continue }
    if crosses(ax, az, bx, bz, cx, cz, dx, dz, loose) { return false }
  }
  true
}

# Cuts an outline into triangles, always taking off the corner with the shortest cut.
fn triangles(ps: [int]) -> [int] <fails> {
  var n = len(ps) / 3
  let left: [int] = []
  let ear = array(n, false)
  let out: [int] = []
  for i in 0..n { push(left, i) }
  for i in 0..n { let a = (i + 1) % n; ear[a] = joins(ps, left, n, i, (i + 2) % n, false) }
  while n > 3 {
    var best = -1
    var least = 0
    for i in 0..n {
      if !ear[(i + 1) % n] { continue }
      let d = apart(ps, left[i], left[(i + 2) % n])
      if best < 0 || d < least { best = i; least = d }
    }
    if best < 0 {
      # overlapping corners: accept a cut that only touches
      for i in 0..n {
        if !joins(ps, left, n, i, (i + 2) % n, true) { continue }
        let d = apart(ps, left[i], left[(i + 3) % n])
        if best < 0 || d < least { best = i; least = d }
      }
      if best < 0 { return out }
    }
    var a = (best + 1) % n
    push(out, left[best]); push(out, left[a]); push(out, left[(best + 2) % n])
    n -= 1
    for k in a..n { left[k] = left[k + 1]; ear[k] = ear[k + 1] }
    if a >= n { a = 0 }
    let prev = (a + n - 1) % n
    ear[prev] = joins(ps, left, n, (prev + n - 1) % n, a, false)
    ear[a] = joins(ps, left, n, prev, (a + 1) % n, false)
  }
  push(out, left[0]); push(out, left[1]); push(out, left[2])
  out
}
fn apart(ps: [int], a: int, b: int) -> int <fails> { let dx = ps[b * 3] - ps[a * 3]; let dz = ps[b * 3 + 2] - ps[a * 3 + 2]; dx * dx + dz * dz }

struct NavShape { verts: [int], first: [int], corners: [int] }

fn polygons(all: [NavOutline], wide: int) -> NavShape <fails> {
  let verts: [int] = []
  let first = [0]
  let corners: [int] = []
  # corners in the same place become one: chains of vertex numbers, by place
  let chain = array(4096, -1)
  let next: [int] = []
  for one in all {
    let ps = one.points
    let n = len(ps) / 3
    if n < 3 { continue }
    let tris = triangles(ps)
    let number: [int] = []
    for i in 0..n { push(number, vertex(verts, chain, next, ps[i * 3], ps[i * 3 + 1], ps[i * 3 + 2])) }
    # six slots for each polygon
    let polys = array(len(tris) * 2, -1)
    let sides = array(len(tris) / 3 + 1, 0)
    var k = 0
    for t in 0..len(tris) / 3 {
      let a = tris[t * 3]
      let b = tris[t * 3 + 1]
      let c = tris[t * 3 + 2]
      if a == b || b == c || a == c { continue }
      polys[k * 6] = number[a]; polys[k * 6 + 1] = number[b]; polys[k * 6 + 2] = number[c]
      sides[k] = 3
      k += 1
    }
    k = join_polygons(polys, sides, k, verts)
    for p in 0..k {
      for i in 0..sides[p] { push(corners, polys[p * 6 + i]) }
      push(first, len(corners))
    }
  }
  NavShape { verts: verts, first: first, corners: corners }
}

fn vertex(verts: [int], chain: [int], next: [int], x: int, y: int, z: int) -> int <fails> {
  let h = (x * 73 + z * 1031) % 4096
  var found = -1
  var v = chain[h]
  while v >= 0 {
    if verts[v * 3] == x && verts[v * 3 + 2] == z && size(verts[v * 3 + 1] - y) <= 2 { found = v }
    v = next[v]
  }
  if found >= 0 { return found }
  v = len(next)
  push(verts, x); push(verts, y); push(verts, z)
  push(next, chain[h])
  chain[h] = v
  v
}

struct NavSeam { long: int, a: int, b: int }          # an edge two polygons share: its length squared, and where it is in each

# Joins polygons across their longest shared edges while they stay convex and have at most six corners.
fn join_polygons(polys: [int], sides: [int], count: int, verts: [int]) -> int <fails> {
  var n = count
  # the best partner after it in the list for each polygon, so a join only looks again at what it changed
  let best = array(n, 0)
  let with = array(n, -1)
  for p in 0..n { find_partner(polys, sides, n, verts, best, with, p) }
  while true {
    var p = -1
    var long = 0
    for i in 0..n { if best[i] > long { long = best[i]; p = i } }
    if p < 0 { return n }
    let q = with[p]
    let s = seam(polys, sides, p, q, verts)
    let sp = sides[p]
    let sq = sides[q]
    let new: [int] = []
    for i in 0..sp - 1 { push(new, polys[p * 6 + (s.a + 1 + i) % sp]) }
    for i in 0..sq - 1 { push(new, polys[q * 6 + (s.b + 1 + i) % sq]) }
    for i in 0..len(new) { polys[p * 6 + i] = new[i] }
    sides[p] = len(new)
    n -= 1
    # the last one moves into the gap
    for i in 0..6 { polys[q * 6 + i] = polys[n * 6 + i] }
    sides[q] = sides[n]
    for i in 0..n {
      let w = with[i]
      if i == p || i == q || w == p || w == q || w == n { find_partner(polys, sides, n, verts, best, with, i) }
      else {
        for other in 0..2 {
          let j = if other == 0 { p } else { q }
          if j <= i || j >= n { continue }
          let t = seam(polys, sides, i, j, verts)
          if t.long > best[i] || (t.long == best[i] && t.long > 0 && j < with[i]) { best[i] = t.long; with[i] = j }
        }
      }
    }
  }
  n
}
fn find_partner(polys: [int], sides: [int], n: int, verts: [int], best: [int], with: [int], p: int) <fails> {
  var long = 0
  var other = -1
  for q in p + 1..n { let s = seam(polys, sides, p, q, verts); if s.long > long { long = s.long; other = q } }
  best[p] = long
  with[p] = other
}
fn seam(polys: [int], sides: [int], p: int, q: int, verts: [int]) -> NavSeam <fails> {
  let none = NavSeam { long: -1, a: -1, b: -1 }
  let n = sides[p]
  let m = sides[q]
  if n + m > 8 { return none }
  var a = -1
  var b = -1
  for i in 0..n {
    let c = polys[p * 6 + i]
    let d = polys[p * 6 + (if i + 1 < n { i + 1 } else { 0 })]
    for j in 0..m {
      let e = polys[q * 6 + j]
      if e != c && e != d { continue }
      let f = polys[q * 6 + (if j + 1 < m { j + 1 } else { 0 })]
      if (e == d && f == c) || (e == c && f == d) { a = i; b = j; break }
    }
  }
  if a < 0 { return none }
  if turn(verts, polys[p * 6 + (a + n - 1) % n], polys[p * 6 + a], polys[q * 6 + (b + 2) % m]) >= 0 { return none }
  if turn(verts, polys[q * 6 + (b + m - 1) % m], polys[q * 6 + b], polys[p * 6 + (a + 2) % n]) >= 0 { return none }
  NavSeam { long: apart(verts, polys[p * 6 + a], polys[p * 6 + (a + 1) % n]), a: a, b: b }
}

# ---- all together ----

# The walkable map of a level. Fails if a triangle names a corner that isn't there.
fn build(verts: [float], tris: [int], w: NavWalker) -> NavMesh <fails>
    requires w.cell > 0.0 && w.cell_height > 0.0 {
  if len(tris) < 3 { return empty() }
  let a = tris[0] * 3
  var x0 = verts[a]
  var y0 = verts[a + 1]
  var z0 = verts[a + 2]
  var x1 = x0
  var y1 = y0
  var z1 = z0
  for t in tris {
    let x = verts[t * 3]
    let y = verts[t * 3 + 1]
    let z = verts[t * 3 + 2]
    if x < x0 { x0 = x }
    if x > x1 { x1 = x }
    if y < y0 { y0 = y }
    if y > y1 { y1 = y }
    if z < z0 { z0 = z }
    if z > z1 { z1 = z }
  }
  let wide = floor((x1 - x0) / w.cell + 0.5)
  let deep = floor((z1 - z0) / w.cell + 0.5)
  if wide < 1 || deep < 1 { return empty() }
  let tall = whole_up(w.height / w.cell_height)
  let climb = floor(w.climb / w.cell_height)
  let radius = whole_up(w.radius / w.cell)
  let solid = draw(verts, tris, w, x0, y0, z0, y1 - y0, wide, deep, climb)
  clear_tops(solid, tall, climb)
  let open = open_floor(solid, tall, climb)
  if radius > 0 {
    let near = distances(open)
    for i in 0..len(near) { if near[i] < radius * 2 { open.walk[i] = false } }
  }
  let region = regions(open, distances(open), w.small, w.merge)
  let shape = polygons(outlines(open, region, w.edge_error, w.edge_length / w.cell), wide)
  finish(shape, open, x0, y0, z0, w)
}

fn finish(s: NavShape, o: NavOpen, x0: float, y0: float, z0: float, w: NavWalker) -> NavMesh <fails> {
  let verts: [float] = []
  for v in 0..len(s.verts) / 3 {
    push(verts, x0 + float(s.verts[v * 3]) * w.cell)
    push(verts, y0 + float(s.verts[v * 3 + 1]) * w.cell_height)
    push(verts, z0 + float(s.verts[v * 3 + 2]) * w.cell)
  }
  let polys = len(s.first) - 1
  # who is across each edge: edges waiting for their other side, by their lower corner
  let beyond = array(len(s.corners), -1)
  let owner = array(len(s.corners), 0)
  let waiting = array(len(s.verts) / 3, -1)
  let next = array(len(s.corners), -1)
  let centre: [float] = []
  for p in 0..polys {
    let a = s.first[p]
    let b = s.first[p + 1]
    var x = 0.0
    var y = 0.0
    var z = 0.0
    for i in a..b {
      owner[i] = p
      let c = s.corners[i]
      let d = s.corners[if i + 1 < b { i + 1 } else { a }]
      x += verts[c * 3]
      y += verts[c * 3 + 1]
      z += verts[c * 3 + 2]
      let low = smaller(c, d)
      var k = waiting[low]
      while k >= 0 {
        let q = owner[k]
        let f = s.corners[if k + 1 < s.first[q + 1] { k + 1 } else { s.first[q] }]
        if s.corners[k] == d && f == c && beyond[k] < 0 && q != p { beyond[k] = p; beyond[i] = q; break }
        k = next[k]
      }
      if k < 0 { next[i] = waiting[low]; waiting[low] = i }
    }
    let n = float(b - a)
    push(centre, x / n); push(centre, y / n); push(centre, z / n)
  }
  # polygons by place, about 16 squares to a side
  let side = 16
  let bw = o.wide / side + 1
  let bd = o.deep / side + 1
  let total = array(bw * bd + 1, 0)
  let box: [int] = []
  for p in 0..polys {
    var l = o.wide
    var r = 0
    var t = o.deep
    var u = 0
    for i in s.first[p]..s.first[p + 1] {
      let x = s.verts[s.corners[i] * 3]
      let z = s.verts[s.corners[i] * 3 + 2]
      l = smaller(l, x); r = larger(r, x); t = smaller(t, z); u = larger(u, z)
    }
    push(box, l / side); push(box, r / side); push(box, t / side); push(box, u / side)
    for z in t / side..u / side + 1 { for x in l / side..r / side + 1 { total[z * bw + x + 1] += 1 } }
  }
  for b in 1..len(total) { total[b] += total[b - 1] }
  let list = array(total[len(total) - 1], 0)
  let at: [int] = []
  for x in total { push(at, x) }
  for p in 0..polys { for z in box[p * 4 + 2]..box[p * 4 + 3] + 1 { for x in box[p * 4]..box[p * 4 + 1] + 1 {
    let b = z * bw + x
    list[at[b]] = p
    at[b] += 1
  } } }
  NavMesh { x0: x0, y0: y0, z0: z0, cell: w.cell, cell_height: w.cell_height, wide: o.wide, deep: o.deep, climb: w.climb,
    verts: verts, first: s.first, corners: s.corners, beyond: beyond, centre: centre, column: o.column, floor: o.y,
    bucket_side: side, buckets_wide: bw, buckets_deep: bd, bucket: total, bucket_list: list }
}

# ---- 5. where am I? ----

# A place on the map: the polygon it's in (-1: nowhere), and the point itself.
struct NavSpot { poly: int, x: float, y: float, z: float }

fn nowhere() -> NavSpot { NavSpot { poly: -1, x: 0.0, y: 0.0, z: 0.0 } }

# Twice the area of the triangle a b c seen from above: the sign says which side of a-b holds c.
fn side(ax: float, az: float, bx: float, bz: float, cx: float, cz: float) -> float { (cx - ax) * (bz - az) - (bx - ax) * (cz - az) }

# How far along a-b (0.0 to 1.0) the nearest point to p is.
fn along(px: float, pz: float, ax: float, az: float, bx: float, bz: float) -> float {
  let dx = bx - ax
  let dz = bz - az
  let d = dx * dx + dz * dz
  let t = (px - ax) * dx + (pz - az) * dz
  if t <= 0.0 { 0.0 } else if t >= d { 1.0 } else { t / d }
}

fn inside(m: NavMesh, p: int, x: float, z: float) -> bool <fails> {
  var is_in = false
  let b = m.first[p + 1]
  var j = m.corners[b - 1] * 3
  for i in m.first[p]..b {
    let k = m.corners[i] * 3
    let kz = m.verts[k + 2]
    let jz = m.verts[j + 2]
    if (kz > z) != (jz > z) {
      let kx = m.verts[k]
      if x < (m.verts[j] - kx) * (z - kz) / (jz - kz) + kx { is_in = !is_in }
    }
    j = k
  }
  is_in
}

# The height of polygon p at x, z, taking it as flat triangles around its first corner.
fn flat_height(m: NavMesh, p: int, x: float, z: float) -> float <fails> {
  let a = m.corners[m.first[p]] * 3
  let ax = m.verts[a]
  let ay = m.verts[a + 1]
  let az = m.verts[a + 2]
  for i in m.first[p] + 1..m.first[p + 1] - 1 {
    let b = m.corners[i] * 3
    let c = m.corners[i + 1] * 3
    let bx = m.verts[b] - ax
    let bz = m.verts[b + 2] - az
    let cx = m.verts[c] - ax
    let cz = m.verts[c + 2] - az
    let d = bx * cz - bz * cx
    if d != 0.0 {
      let u = ((x - ax) * cz - (z - az) * cx) / d
      let v = (bx * (z - az) - bz * (x - ax)) / d
      if u >= -0.0001 && v >= -0.0001 && u + v <= 1.0001 { return ay + (m.verts[b + 1] - ay) * u + (m.verts[c + 1] - ay) * v }
    }
  }
  m.centre[p * 3 + 1]
}

# The floor nearest to height y in one grid square, or -1.
fn floor_in(m: NavMesh, x: int, z: int, y: float) -> int <fails> {
  if x < 0 || z < 0 || x >= m.wide || z >= m.deep { return -1 }
  var best = -1
  var off = 0.0
  for i in m.column[z * m.wide + x]..m.column[z * m.wide + x + 1] {
    let d = abs(float(m.floor[i]) - y)
    if best < 0 || d < off { best = i; off = d }
  }
  best
}

# How high the ground is at x, z, near height y. Where there's no ground within reach, y.
fn height(m: NavMesh, x: float, y: float, z: float) -> float {
  let gx = (x - m.x0) / m.cell - 0.5
  let gz = (z - m.z0) / m.cell - 0.5
  let gy = (y - m.y0) / m.cell_height
  let ix = floor(gx)
  let iz = floor(gz)
  let reach = m.climb / m.cell_height + 1.0
  var sum = 0.0
  var weight = 0.0
  for k in 0..4 {              # the four squares around, the nearer counting for more
    let sx = k & 1
    let sz = k >> 1
    let i = floor_in(m, ix + sx, iz + sz, gy) or -1
    let h = if i < 0 { 0.0 } else { float(m.floor[i] or 0) }
    if i >= 0 && abs(h - gy) <= reach {
      let fx = gx - float(ix)
      let fz = gz - float(iz)
      let w = (if sx == 1 { fx } else { 1.0 - fx }) * (if sz == 1 { fz } else { 1.0 - fz })
      sum += h * w
      weight += w
    }
  }
  if weight > 0.0 { m.y0 + sum / weight * m.cell_height } else { y }
}

# The nearest point of polygon p to x, z.
fn nearest_in(m: NavMesh, p: int, x: float, z: float) -> NavSpot <fails> {
  if inside(m, p, x, z) { return NavSpot { poly: p, x: x, y: flat_height(m, p, x, z), z: z } }
  var best = NavSpot { poly: p, x: x, y: 0.0, z: z }
  var near = -1.0
  let b = m.first[p + 1]
  var j = m.corners[b - 1] * 3
  for i in m.first[p]..b {
    let k = m.corners[i] * 3
    let ax = m.verts[j]
    let az = m.verts[j + 2]
    let bx = m.verts[k]
    let bz = m.verts[k + 2]
    let t = along(x, z, ax, az, bx, bz)
    let qx = ax + (bx - ax) * t
    let qz = az + (bz - az) * t
    let d = (qx - x) * (qx - x) + (qz - z) * (qz - z)
    if near < 0.0 || d < near {
      near = d
      best = NavSpot { poly: p, x: qx, y: m.verts[j + 1] + (m.verts[k + 1] - m.verts[j + 1]) * t, z: qz }
    }
    j = k
  }
  best
}

# The nearest place someone can stand to x, y, z, looking up to `reach` away. poly is -1 if there's none.
fn nearest(m: NavMesh, x: float, y: float, z: float, reach: float) -> NavSpot { nearest_or_fail(m, x, y, z, reach) or nowhere() }

fn nearest_or_fail(m: NavMesh, x: float, y: float, z: float, reach: float) -> NavSpot <fails> {
  if count(m) == 0 || !(reach >= 0.0) { return nowhere() }
  let side = m.cell * float(m.bucket_side)
  let last_x = float(m.buckets_wide - 1)
  let last_z = float(m.buckets_deep - 1)
  let l = floor(min(max((x - reach - m.x0) / side, 0.0), last_x))
  let r = floor(min(max((x + reach - m.x0) / side, 0.0), last_x))
  let t = floor(min(max((z - reach - m.z0) / side, 0.0), last_z))
  let u = floor(min(max((z + reach - m.z0) / side, 0.0), last_z))
  var best = nowhere()
  var near = reach * reach
  for bz in t..u + 1 { for bx in l..r + 1 {
    let b = bz * m.buckets_wide + bx
    for i in m.bucket[b]..m.bucket[b + 1] {
      let s = nearest_in(m, m.bucket_list[i], x, z)
      let dx = s.x - x
      let dz = s.z - z
      # standing over a polygon, a step's height up or down costs nothing
      let up = if dx == 0.0 && dz == 0.0 { max(abs(s.y - y) - m.climb, 0.0) } else { s.y - y }
      let d = dx * dx + dz * dz + up * up
      if d < near || (d <= near && best.poly < 0) { near = d; best = s }
    }
  } }
  if best.poly >= 0 { best.y = height(m, best.x, best.y, best.z) }
  best
}

# ---- 6. ways through ----

# Working space for searches, so that many of them needn't make their own.
struct NavSearch {
  round: [int],                              # one number: which search this is
  seen: [int],                               # the search that last touched each polygon
  from: [int], cost: [float], total: [float],
  x: [float], y: [float], z: [float],        # where the search entered it
  slot: [int],                               # its place in `heap`, or -1
  heap: [int]
}

fn search(m: NavMesh) -> NavSearch {
  let n = count(m)
  NavSearch { round: [0], seen: array(n, 0), from: array(n, -1), cost: array(n, 0.0), total: array(n, 0.0), x: array(n, 0.0), y: array(n, 0.0), z: array(n, 0.0), slot: array(n, -1), heap: [] }
}

fn clear(xs: [int]) { for i in 0..len(xs) { pop(xs) or 0 } }
fn clear_floats(xs: [float]) { for i in 0..len(xs) { pop(xs) or 0.0 } }

fn distance(ax: float, ay: float, az: float, bx: float, by: float, bz: float) -> float {
  sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + (bz - az) * (bz - az))
}

# Moves the polygon at place i of the heap up to where it belongs.
fn rise(heap: [int], slot: [int], total: [float], from: int) <fails> {
  var i = from
  let p = heap[i]
  let t = total[p]
  while i > 0 {
    let up = (i - 1) / 2
    let q = heap[up]
    if total[q] <= t { break }
    heap[i] = q
    slot[q] = i
    i = up
  }
  heap[i] = p
  slot[p] = i
}

# Takes the polygon with the smallest total off the heap.
fn take(heap: [int], slot: [int], total: [float]) -> int <fails> {
  let first = heap[0]
  slot[first] = -1
  let p = pop(heap)
  let n = len(heap)
  if n == 0 { return first }
  let t = total[p]
  var i = 0
  while i * 2 + 1 < n {
    var down = i * 2 + 1
    if down + 1 < n { if total[heap[down + 1]] < total[heap[down]] { down += 1 } }
    let q = heap[down]
    if total[q] >= t { break }
    heap[i] = q
    slot[q] = i
    i = down
  }
  heap[i] = p
  slot[p] = i
  first
}

# The polygons to cross from a to b, written to `out` last one first: the target end is out[0], and
# the start is at the end, where it's quick to drop. If b can't be reached, they lead as near as
# possible. Gives how many polygons it looked at.
fn route(m: NavMesh, s: NavSearch, a: NavSpot, b: NavSpot, out: [int]) -> int <fails> {
  clear(out)
  clear(s.heap)
  s.round[0] += 1
  let round = s.round[0]
  let p0 = a.poly
  s.seen[p0] = round; s.from[p0] = -1; s.cost[p0] = 0.0
  s.x[p0] = a.x; s.y[p0] = a.y; s.z[p0] = a.z
  s.total[p0] = distance(a.x, a.y, a.z, b.x, b.y, b.z) * 0.999
  s.slot[p0] = 0
  push(s.heap, p0)
  var best = p0
  var left = s.total[p0]
  var looked = 0
  while len(s.heap) > 0 {
    let p = take(s.heap, s.slot, s.total)
    looked += 1
    if p == b.poly { best = p; break }
    let px = s.x[p]
    let py = s.y[p]
    let pz = s.z[p]
    let start = m.first[p]
    let end = m.first[p + 1]
    for i in start..end {
      let q = m.beyond[i]
      if q >= 0 && q != s.from[p] {
        if s.seen[q] != round {
          let c = m.corners[i] * 3
          let d = m.corners[if i + 1 < end { i + 1 } else { start }] * 3
          s.seen[q] = round
          s.slot[q] = -1
          s.total[q] = -1.0                  # not reached yet
          s.x[q] = (m.verts[c] + m.verts[d]) * 0.5
          s.y[q] = (m.verts[c + 1] + m.verts[d + 1]) * 0.5
          s.z[q] = (m.verts[c + 2] + m.verts[d + 2]) * 0.5
        }
        var cost = s.cost[p] + distance(px, py, pz, s.x[q], s.y[q], s.z[q])
        var rest = distance(s.x[q], s.y[q], s.z[q], b.x, b.y, b.z)
        if q == b.poly { cost += rest; rest = 0.0 } else { rest *= 0.999 }
        let total = cost + rest
        if s.total[q] < 0.0 || total < s.total[q] {
          s.from[q] = p; s.cost[q] = cost; s.total[q] = total
          if s.slot[q] < 0 { s.slot[q] = len(s.heap); push(s.heap, q) }
          rise(s.heap, s.slot, s.total, s.slot[q])
          if rest < left { left = rest; best = q }
        }
      }
    }
  }
  var p = best
  while p >= 0 { push(out, p); p = s.from[p] }
  looked
}

# The edge of p that leads to q: the place in `corners` where it starts, or -1.
fn edge_to(m: NavMesh, p: int, q: int) -> int <fails> {
  for i in m.first[p]..m.first[p + 1] { if m.beyond[i] == q { return i } }
  -1
}

# Pulls the route from `a` to `b` tight, like a string: writes the x, y, z of each corner to turn at
# and then the end, up to `most` points. `route` is target first, as `route` makes it.
fn tighten(m: NavMesh, route: [int], a: NavSpot, b: NavSpot, most: int, out: [float]) -> int <fails> {
  var x = a.x                  # the last corner, and the funnel we can still see through from it
  var y = a.y
  var z = a.z
  var lx = x; var ly = y; var lz = z
  var rx = x; var ry = y; var rz = z
  let n = len(route)
  var at = 0
  var li = 0
  var ri = 0
  var made = 0
  var i = 0
  while i < n && made < most {
    var ax = b.x; var ay = b.y; var az = b.z
    var bx = b.x; var by = b.y; var bz = b.z
    var close = false
    if i + 1 < n {
      let p = route[n - 1 - i]
      let e = edge_to(m, p, route[n - 2 - i])
      if e >= 0 {
        let c = m.corners[e] * 3
        let d = m.corners[if e + 1 < m.first[p + 1] { e + 1 } else { m.first[p] }] * 3
        ax = m.verts[c]; ay = m.verts[c + 1]; az = m.verts[c + 2]
        bx = m.verts[d]; by = m.verts[d + 1]; bz = m.verts[d + 2]
        if i == 0 {            # already in the doorway
          let t = along(x, z, ax, az, bx, bz)
          let ex = ax + (bx - ax) * t - x
          let ez = az + (bz - az) * t - z
          close = ex * ex + ez * ez < 0.000001
        }
      }
    }
    if !close {
      var turned = false
      if side(x, z, rx, rz, bx, bz) <= 0.0 {
        if (x == rx && z == rz) || side(x, z, lx, lz, bx, bz) > 0.0 { rx = bx; ry = by; rz = bz; ri = i }
        else { x = lx; y = ly; z = lz; at = li; turned = true }
      }
      if !turned && side(x, z, lx, lz, ax, az) >= 0.0 {
        if (x == lx && z == lz) || side(x, z, rx, rz, ax, az) < 0.0 { lx = ax; ly = ay; lz = az; li = i }
        else { x = rx; y = ry; z = rz; at = ri; turned = true }
      }
      if turned {
        push(out, x); push(out, y); push(out, z)
        made += 1
        lx = x; ly = y; lz = z; li = at
        rx = x; ry = y; rz = z; ri = at
        i = at
      }
    }
    i += 1
  }
  if made < most {
    let k = len(out)
    let same = if made > 0 { out[k - 3] == b.x && out[k - 1] == b.z } else { false }
    if !same { push(out, b.x); push(out, b.y); push(out, b.z); made += 1 }
  }
  made
}

struct WayPoint { x: float, y: float, z: float }

# The points to walk through, from the first to the last. If the way is blocked it goes as near as it
# can; it's empty if either end is more than 2 units from anywhere walkable.
fn path(m: NavMesh, x: float, y: float, z: float, to_x: float, to_y: float, to_z: float) -> [WayPoint] {
  path_or_fail(m, x, y, z, to_x, to_y, to_z) or []
}

fn path_or_fail(m: NavMesh, x: float, y: float, z: float, to_x: float, to_y: float, to_z: float) -> [WayPoint] <fails> {
  let a = nearest(m, x, y, z, 2.0)
  let b = nearest(m, to_x, to_y, to_z, 2.0)
  let way: [WayPoint] = []
  if a.poly < 0 || b.poly < 0 { return way }
  let polys: [int] = []
  route(m, search(m), a, b, polys)
  let end = if polys[0] == b.poly { b } else { nearest_in(m, polys[0], b.x, b.z) }
  let flat: [float] = []
  tighten(m, polys, a, end, 2 * len(polys) + 2, flat)
  push(way, WayPoint { x: a.x, y: a.y, z: a.z })
  for i in 0..len(flat) / 3 {
    let h = height(m, flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2])
    push(way, WayPoint { x: flat[i * 3], y: h, z: flat[i * 3 + 2] })
  }
  way
}

# ---- 7. small moves ----

# Walks from `a` straight towards x, z, sliding along walls. The polygons it crossed are written to
# `out`, the last one first.
fn slide(m: NavMesh, s: NavSearch, a: NavSpot, x: float, z: float, out: [int]) -> NavSpot <fails> {
  clear(out)
  if inside(m, a.poly, x, z) { push(out, a.poly); return NavSpot { poly: a.poly, x: x, y: height(m, x, a.y, z), z: z } }
  let queue = s.heap
  clear(queue)
  s.round[0] += 1
  let round = s.round[0]
  s.seen[a.poly] = round
  s.from[a.poly] = -1
  push(queue, a.poly)
  let mx = (a.x + x) * 0.5     # don't look beyond a circle around the move
  let mz = (a.z + z) * 0.5
  let r = distance(a.x, 0.0, a.z, x, 0.0, z) * 0.5 + 0.001
  var best = NavSpot { poly: a.poly, x: a.x, y: a.y, z: a.z }
  var near = -1.0
  var at = 0
  while at < len(queue) {
    let p = queue[at]
    at += 1
    if inside(m, p, x, z) { best = NavSpot { poly: p, x: x, y: a.y, z: z }; break }
    let b = m.first[p + 1]
    var j = b - 1
    for i in m.first[p]..b {
      let c = m.corners[j] * 3
      let d = m.corners[i] * 3
      let ax = m.verts[c]
      let az = m.verts[c + 2]
      let bx = m.verts[d]
      let bz = m.verts[d + 2]
      let q = m.beyond[j]
      if q < 0 {
        let t = along(x, z, ax, az, bx, bz)
        let wx = ax + (bx - ax) * t
        let wz = az + (bz - az) * t
        let off = (wx - x) * (wx - x) + (wz - z) * (wz - z)
        if near < 0.0 || off < near { near = off; best = NavSpot { poly: p, x: wx, y: a.y, z: wz } }
      } else if s.seen[q] != round {
        let t = along(mx, mz, ax, az, bx, bz)
        let wx = ax + (bx - ax) * t - mx
        let wz = az + (bz - az) * t - mz
        if wx * wx + wz * wz <= r * r { s.seen[q] = round; s.from[q] = p; push(queue, q) }
      }
      j = i
    }
  }
  var p = best.poly
  while p >= 0 { push(out, p); p = s.from[p] }
  best.y = height(m, best.x, if best.poly == a.poly { a.y } else { flat_height(m, best.poly, best.x, best.z) }, best.z)
  best
}

# How much of the straight walk from `a` to x, z is clear: 1.0 if all of it. The polygons it crosses
# are written to `out`, the first one first.
fn sight(m: NavMesh, a: NavSpot, x: float, z: float, out: [int]) -> float <fails> {
  clear(out)
  var p = a.poly
  var far = 0.0
  let dx = x - a.x
  let dz = z - a.z
  for step in 0..len(m.first) {
    push(out, p)
    # where the line leaves this polygon
    var enter = 0.0
    var leave = 1.0
    var by = -1
    let b = m.first[p + 1]
    var j = b - 1
    for i in m.first[p]..b {
      let c = m.corners[j] * 3
      let d = m.corners[i] * 3
      let ex = m.verts[d] - m.verts[c]
      let ez = m.verts[d + 2] - m.verts[c + 2]
      let n = ez * (a.x - m.verts[c]) - ex * (a.z - m.verts[c + 2])
      let v = ex * dz - ez * dx
      if abs(v) < 0.00000001 { if n < 0.0 { return far } }
      else {
        let t = n / v
        if v < 0.0 { if t > enter { enter = t; if enter > leave { return far } } }
        else if t < leave { leave = t; by = j; if leave < enter { return far } }
      }
      j = i
    }
    if by < 0 { return 1.0 }
    far = max(far, leave)
    let q = m.beyond[by]
    if q < 0 { return far }
    p = q
  }
  far
}
