# A float is read out of bytes only if all of it lies in them. Natively one that began up to seven bytes before their start used to be read too.
let b = concat(f64_bytes(1.5), f32_bytes(0.25))
print(read_f64(b, 0) or -1.0, read_f32(b, 8) or -1.0)
var eight = ""
var four = ""
for i in 0 - 9..len(b) + 2 {
  if let x = read_f64(b, i) { eight = eight + " " + str(i) }
  if let x = read_f32(b, i) { four = four + " " + str(i) }
}
print("a float of 8 bytes can begin at" + eight)
print("one of 4 bytes at" + four)
let small = new_bytes(3)
print(read_f32(small, 0) or -1.0, read_f32(small, -1) or -1.0, read_f64(slice(b, 0, 7) or b, 0) or -1.0)
