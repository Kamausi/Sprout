# Numbers go into bytes and come out again as files and graphics cards have them: the lowest byte first, 4 or 8 bytes each.
fn shown(b: bytes) -> str {
  var s = ""
  for x in b { s = s + (if len(s) > 0 { " " } else { "" }) + str(x) }
  s
}

let b = new_bytes(16)
try {
  write_f32(b, 0, 1.5)
  write_i32(b, 4, -2)
  write_f64(b, 8, 0.1)
  print(shown(b))
  print(read_f32(b, 0), read_i32(b, 4), read_f64(b, 8))

  # Only the lowest 32 bits of a whole number fit, and a float of 4 bytes has fewer digits
  write_i32(b, 4, 4294967296 * 5 + 7)
  write_f32(b, 0, 0.1)
  print(read_i32(b, 4), read_f32(b, 0))
} else { print("this doesn't happen") }

# All of a number has to lie in the bytes. If it doesn't, nothing is written
for i in [-1, 9, 12, 13, 16] {
  let four = try { write_i32(b, i, 0); "fits" } else { "doesn't" }
  let eight = try { write_f64(b, i, 0.0); "fits" } else { "doesn't" }
  print("at", i, "a number of 4 bytes", four, "and one of 8", eight)
}

# What a failure leaves behind is undone
let before = shown(b)
try {
  write_f64(b, 0, 2.5)
  copy_bytes(b, 8, b, 0, 8)
  write_i32(b, 14, 1)
} else { print("undone:", shown(b) == before) }

# Bytes can be copied onto themselves: they're all read before the first is written
let row = bytes_from([1, 2, 3, 4, 5, 6, 7, 8])
let part = slice(row, 2, 6) or row
try {
  copy_bytes(row, 2, row, 0, 5)
  print(shown(row))
  copy_bytes(row, 0, row, 3, 4)
  print(shown(row))
  copy_bytes(part, 0, bytes_from([9, 9, 9]), 1, 2)
  print(shown(row), "|", shown(part))
  copy_bytes(row, 5, row, 0, 4)
} else { print("too many. All of it is undone:", shown(row), "|", shown(part)) }

# What's no number has one way to be written, wherever the program runs
let huge = 1.0e300 * 1.0e300
print(shown(f32_bytes(huge - huge)), "|", shown(f64_bytes(sqrt(-1.0))), "|", shown(f32_bytes(huge)))

# Sine and cosine are worked out by Sprout itself, so their last digits are the same everywhere too
var sum = 0.0
for i in 0..1000 { sum = sum + sin(float(i) * 0.37) * cos(float(i * i)) }
print(sum, sin(1.0e22), cos(-1.0e300))
