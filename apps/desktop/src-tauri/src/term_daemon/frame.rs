use super::{Error, MAX_FRAME};

#[derive(Debug, PartialEq, Eq)]
pub struct Frame<'a> {
    pub json: &'a [u8],
    pub tail: &'a [u8],
}

/// Bytes required for one frame, available before allocating its body. `total` excludes its own word.
pub fn frame_length(prefix: &[u8]) -> Result<usize, Error> {
    let word: [u8; 4] = prefix
        .get(..4)
        .ok_or(Error::Truncated)?
        .try_into()
        .map_err(|_| Error::Truncated)?;
    let total = u32::from_be_bytes(word) as u64;
    if total + 4 > MAX_FRAME as u64 {
        return Err(Error::TooLarge);
    }
    if total < 4 {
        return Err(Error::InvalidLength);
    }
    Ok(total as usize + 4)
}

/// Decode exactly one frame, borrowing both slices. JSON is interpreted strictly by messages::decode.
pub fn decode(bytes: &[u8]) -> Result<Frame<'_>, Error> {
    let length = frame_length(bytes)?;
    let word: [u8; 4] = bytes
        .get(4..8)
        .ok_or(Error::Truncated)?
        .try_into()
        .map_err(|_| Error::Truncated)?;
    let json_length = u32::from_be_bytes(word) as usize;
    if json_length > length - 8 {
        return Err(Error::InvalidLength);
    }
    if bytes.len() < length {
        return Err(Error::Truncated);
    }
    if bytes.len() > length {
        return Err(Error::TrailingBytes);
    }
    Ok(Frame {
        json: &bytes[8..8 + json_length],
        tail: &bytes[8 + json_length..],
    })
}

pub fn encode(json: &[u8], tail: &[u8]) -> Result<Vec<u8>, Error> {
    let length = 8usize
        .checked_add(json.len())
        .and_then(|n| n.checked_add(tail.len()))
        .ok_or(Error::TooLarge)?;
    if length > MAX_FRAME {
        return Err(Error::TooLarge);
    }
    let mut bytes = Vec::with_capacity(length);
    bytes.extend_from_slice(&((length - 4) as u32).to_be_bytes());
    bytes.extend_from_slice(&(json.len() as u32).to_be_bytes());
    bytes.extend_from_slice(json);
    bytes.extend_from_slice(tail);
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_binary_roundtrip_and_exact_layout() {
        let bytes = encode(b"{}", &[0, 255]).unwrap();
        assert_eq!(bytes, [0, 0, 0, 8, 0, 0, 0, 2, b'{', b'}', 0, 255]);
        assert_eq!(
            decode(&bytes).unwrap(),
            Frame {
                json: b"{}",
                tail: &[0, 255]
            }
        );
    }

    #[test]
    fn frame_refuses_lengths_before_slicing_or_allocating() {
        assert_eq!(decode(&[0; 3]), Err(Error::Truncated));
        assert_eq!(decode(&[0; 8]), Err(Error::InvalidLength));
        assert_eq!(decode(&[0, 0, 0, 4, 0, 0, 0, 1]), Err(Error::InvalidLength));
        assert_eq!(decode(&[255; 8]), Err(Error::TooLarge));
        assert_eq!(
            decode(&[0, 0, 0, 6, 0, 0, 0, 2, b'{']),
            Err(Error::Truncated)
        );
        assert_eq!(
            decode(&[0, 0, 0, 6, 0, 0, 0, 2, b'{', b'}', 0]),
            Err(Error::TrailingBytes)
        );
    }

    #[test]
    fn frame_limit_includes_both_length_words() {
        let tail = vec![0; MAX_FRAME - 10];
        let at_cap = encode(b"{}", &tail).unwrap();
        assert_eq!(at_cap.len(), 1_048_576);
        assert_eq!(decode(&at_cap).unwrap().tail.len(), tail.len());
        assert_eq!(encode(b"{}", &vec![0; MAX_FRAME - 9]), Err(Error::TooLarge));
        let mut over = at_cap;
        over.push(0);
        over[..4].copy_from_slice(&1_048_573u32.to_be_bytes());
        assert_eq!(decode(&over), Err(Error::TooLarge));
    }

    #[test]
    fn frame_cut_grown_and_arbitrary_inputs_never_panic() {
        let valid = encode(br#"{"protocol":1,"type":"input","id":"s1"}"#, &[0, 255, 10]).unwrap();
        for cut in 0..valid.len() {
            assert!(decode(&valid[..cut]).is_err(), "cut {cut}");
        }
        for extra in 1..128 {
            let mut grown = valid.clone();
            grown.extend(vec![0; extra]);
            assert_eq!(decode(&grown), Err(Error::TrailingBytes));
        }
        for length in [0, 1, 3, 4, 7, 8, 9, 64, 255, 1024] {
            for byte in [0, 1, 4, 127, 255] {
                let _ = decode(&vec![byte; length]);
            }
        }
        for total in [0u32, 1, 3, 4, 5, 100, 1_048_572, 1_048_573, u32::MAX] {
            for json in [0u32, 1, 4, 100, u32::MAX] {
                let mut bytes = valid.clone();
                bytes[..4].copy_from_slice(&total.to_be_bytes());
                bytes[4..8].copy_from_slice(&json.to_be_bytes());
                let _ = decode(&bytes);
            }
        }
    }
}
