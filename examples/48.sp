# A named number can be too big to add up unchecked.
let vast = 4611686018427387904
fn past(x: int) -> bool { x + vast + vast > 0 }
print(past(-9000000000000000000))
print(past(1))                    # past 64 bits: stops here
