# Numbers in text. `to_int` and `to_float` read a text that is a number, and nothing else; `int` takes the whole number a text begins with.
# However long the text is, and whichever backend runs it, a number comes out exact, or not at all.
fn whole(s: str) -> str { if let n = to_int(s) { str(n) } else { "no" } }
fn real(s: str) -> str { if let x = to_float(s) { str(x) } else { "no" } }

let texts = ["12", " 12 ", "-7", "+7", "-0", "007", "1_000_000", "0x1f", "-0x1F", "0b101", "0o17", "12 apples", "", " ", "-", "_", "0x", "1.5", "1e3",
  "999999999999999", "9999999999999999", "9007199254740991", "9007199254740992", "9007199254740993", "-9007199254740993",
  "9223372036854775807", "9223372036854775808", "-9223372036854775808", "-9223372036854775809", "0x7fffffffffffffff", "0x8000000000000000", "123456789012345678901234567890",
  "000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000042"]
for s in texts { print("to_int(\"" + s + "\")", whole(s)) }
for s in ["1.5", "-0", "-0.0", ".5", "5.", ".", "+.25", "0.1", "123456.789", "1e3", "1E-3", "1e", "1e400", "-1e-400", "inf", "-inf", "nan", "infinity", "9007199254740993", "0.30000000000000004", "1.2.3", " 2 ", "2 x"] { print("to_float(\"" + s + "\")", real(s)) }
for s in ["12 apples", "0x1f.", "0xg", "-3.99", "+4", "apples", "", " 88\n", "1e3", "9007199254740993!", "-9223372036854775808", "0b1"] { print("int(\"" + s + "\")", int(s)) }
print(int("0000000000000000000012 apples") == 12, int("-0x00000000000000000010") == -16, int("9007199254740991.5") == 9007199254740991, int("9007199254740992") == 9007199254740991 + 1)

# In a loop, so that the web version keeps the text in its own memory, and hands over what's too large for it
fn total(line: str, times: int) -> int {
  var sum = 0
  for i in 0..times { for part in split(line, ",") { sum = (sum * 31 + (to_int(part) or -1) % 1000003) % 1000000007 } }
  sum
}
print(total("1,22,333,x,-4444, 5 ,0x10", 50), total("1,9007199254740993,3", 50), total("9223372036854775807,-9223372036854775808,9223372036854775808", 50))
fn floats(line: str, times: int) -> float {
  var sum = 0.0
  for i in 0..times { for part in split(line, ";") { sum = sum * 0.5 + (to_float(part) or -1.0) } }
  sum
}
print(floats("1;2.5;-3.25;4e2;x;.5", 50), floats("0.1;0.2;0.3", 50), 1.0 / floats("-0", 1), 1.0 / (to_float("-0") or 1.0), 1.0 / float(to_int("-0") or 1))

# A map with numbers that are too large for the web version, looked at and changed there
fn above(m: map[int], key: str, times: int) -> int { var n = 0; for i in 0..times { if (m[key] or 0) > 5 { n += 1 } }; n }
fn down(m: map[int], key: str, times: int) -> int { for i in 0..times { m[key] = (m[key] or 0) - 1 }; len(m) }
let m: map[int] = dict()
m["large"] = to_int("1152921504606846976") or 0
m["small"] = 7
print(above(m, "large", 100), above(m, "small", 100), above(m, "none", 100), down(m, "large", 100), down(m, "small", 100), m["large"] or 0, m["small"] or 0)

print("this one is too large:")
print(int("-9223372036854775809"))
