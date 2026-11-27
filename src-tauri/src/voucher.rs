const FALLBACK_VOUCHER_SECRET: &str =
    "aa367413338289f18c5eccb5ab2903843c4c54b4ec1860e37d7a9034eeb52fc3";

fn voucher_secret() -> &'static str {
    match option_env!("TROY_VOUCHER_SECRET") {
        Some(v) if !v.is_empty() => v,
        _ => FALLBACK_VOUCHER_SECRET,
    }
}

const MAX_SERIAL: u32 = 131_071;
const MAX_AMOUNT: u32 = 16_383;
const MAX_PACKED59: u64 = 576_460_752_303_423_487;

#[derive(Debug, Clone)]
pub struct DecodedVoucher {
    pub serial: u32,
    pub amount: u32,
    pub formatted: String,
}

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (idx, word) in h.iter().enumerate() {
        out[idx * 4..idx * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k_pad = [0u8; 64];
    if key.len() > 64 {
        let hashed = sha256(key);
        k_pad[..32].copy_from_slice(&hashed);
    } else {
        k_pad[..key.len()].copy_from_slice(key);
    }

    let mut i_key_pad = Vec::with_capacity(64 + msg.len());
    let mut o_key_pad = Vec::with_capacity(64 + 32);
    for b in k_pad {
        i_key_pad.push(b ^ 0x36);
        o_key_pad.push(b ^ 0x5c);
    }
    i_key_pad.extend_from_slice(msg);
    let inner = sha256(&i_key_pad);
    o_key_pad.extend_from_slice(&inner);
    sha256(&o_key_pad)
}

pub fn format_digits(digits: &str) -> String {
    format!("{}-{}-{}", &digits[0..6], &digits[6..12], &digits[12..18])
}

pub fn mask_formatted(formatted: &str) -> String {
    let digits: String = formatted.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() != 18 {
        return "******-******-******".to_string();
    }
    format!("{}**-******-**{}", &digits[0..4], &digits[14..18])
}

pub fn verify_and_decode(raw_input: &str) -> Result<DecodedVoucher, String> {
    let digits: String = raw_input.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() != 18 {
        return Err("Scratch card PIN must be exactly 18 digits.".to_string());
    }

    let packed59: u64 = digits
        .parse()
        .map_err(|_| "Invalid scratch card PIN format.".to_string())?;
    if packed59 > MAX_PACKED59 {
        return Err("Invalid scratch card PIN.".to_string());
    }

    let mac28 = ((packed59 >> 31) & 0x0FFF_FFFF) as u32;
    let masked_payload = (packed59 & 0x7FFF_FFFF) as u32;

    let key = voucher_secret().as_bytes();
    let mut mask_input = Vec::with_capacity(5 + 4 + 1 + key.len());
    mask_input.extend_from_slice(b"mask|");
    mask_input.extend_from_slice(&mac28.to_be_bytes());
    mask_input.push(b'|');
    mask_input.extend_from_slice(key);

    let mask_full = sha256(&mask_input);
    let mask32 = u32::from_be_bytes([mask_full[0], mask_full[1], mask_full[2], mask_full[3]]);
    let mask31 = (mask32 >> 1) & 0x7FFF_FFFF;

    let payload = masked_payload ^ mask31;
    let serial = (payload >> 14) & 0x1_FFFF;
    let amount = payload & 0x3FFF;

    if serial < 1 || serial > MAX_SERIAL || amount < 1 || amount > MAX_AMOUNT {
        return Err("Invalid scratch card PIN.".to_string());
    }

    let mut mac_msg = [0u8; 8];
    mac_msg[0..4].copy_from_slice(&serial.to_be_bytes());
    mac_msg[4..8].copy_from_slice(&amount.to_be_bytes());

    let expected_full = hmac_sha256(key, &mac_msg);
    let expected32 = u32::from_be_bytes([
        expected_full[0],
        expected_full[1],
        expected_full[2],
        expected_full[3],
    ]);
    let expected28 = (expected32 >> 4) & 0x0FFF_FFFF;

    if expected28 != mac28 {
        return Err("Invalid scratch card PIN checksum.".to_string());
    }

    Ok(DecodedVoucher {
        serial,
        amount,
        formatted: format_digits(&digits),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_php_generated_vouchers_and_rejects_tampered() {
        let v1 = verify_and_decode("516278-617735-193569").expect("valid PIN 1");
        assert_eq!(v1.serial, 1);
        assert_eq!(v1.amount, 500);

        let v2 = verify_and_decode("317561086933472094").expect("valid PIN 2 without dashes");
        assert_eq!(v2.serial, 42);
        assert_eq!(v2.amount, 1500);

        assert!(verify_and_decode("516278-617735-193568").is_err(), "tampered PIN must fail");
        assert!(verify_and_decode("12345").is_err(), "short PIN must fail");
    }
}
