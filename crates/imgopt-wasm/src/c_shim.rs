//! Minimal freestanding C standard-library shims for `libwebp-sys` and `libdeflate-sys`
//! when targeting `wasm32-unknown-unknown` without an external WASI/Emscripten runtime.

use core::ffi::{c_int, c_void};
use core::ptr;
use std::alloc::{alloc, alloc_zeroed, dealloc, realloc as rust_realloc, Layout};

const ALIGN: usize = 16;
const HEADER_SIZE: usize = 16;

#[no_mangle]
pub unsafe extern "C" fn malloc(size: usize) -> *mut c_void {
    let payload_size = size.max(1);
    let Some(total) = payload_size.checked_add(HEADER_SIZE) else {
        return ptr::null_mut();
    };
    let Ok(layout) = Layout::from_size_align(total, ALIGN) else {
        return ptr::null_mut();
    };
    let base = unsafe { alloc(layout) };
    if base.is_null() {
        return ptr::null_mut();
    }
    unsafe {
        base.cast::<usize>().write(total);
        base.add(HEADER_SIZE).cast::<c_void>()
    }
}

#[no_mangle]
pub unsafe extern "C" fn calloc(nmemb: usize, size: usize) -> *mut c_void {
    let Some(payload) = nmemb.checked_mul(size) else {
        return ptr::null_mut();
    };
    let payload_size = payload.max(1);
    let Some(total) = payload_size.checked_add(HEADER_SIZE) else {
        return ptr::null_mut();
    };
    let Ok(layout) = Layout::from_size_align(total, ALIGN) else {
        return ptr::null_mut();
    };
    let base = unsafe { alloc_zeroed(layout) };
    if base.is_null() {
        return ptr::null_mut();
    }
    unsafe {
        base.cast::<usize>().write(total);
        base.add(HEADER_SIZE).cast::<c_void>()
    }
}

#[no_mangle]
pub unsafe extern "C" fn realloc(ptr_in: *mut c_void, new_size: usize) -> *mut c_void {
    if ptr_in.is_null() {
        return unsafe { malloc(new_size) };
    }
    if new_size == 0 {
        unsafe { free(ptr_in) };
        return ptr::null_mut();
    }
    let Some(new_total) = new_size.checked_add(HEADER_SIZE) else {
        return ptr::null_mut();
    };
    let base = unsafe { ptr_in.cast::<u8>().sub(HEADER_SIZE) };
    let old_total = unsafe { base.cast::<usize>().read() };
    let Ok(old_layout) = Layout::from_size_align(old_total, ALIGN) else {
        return ptr::null_mut();
    };
    let new_base = unsafe { rust_realloc(base, old_layout, new_total) };
    if new_base.is_null() {
        return ptr::null_mut();
    }
    unsafe {
        new_base.cast::<usize>().write(new_total);
        new_base.add(HEADER_SIZE).cast::<c_void>()
    }
}

#[no_mangle]
pub unsafe extern "C" fn free(ptr_in: *mut c_void) {
    if ptr_in.is_null() {
        return;
    }
    let base = unsafe { ptr_in.cast::<u8>().sub(HEADER_SIZE) };
    let total = unsafe { base.cast::<usize>().read() };
    if let Ok(layout) = Layout::from_size_align(total, ALIGN) {
        unsafe { dealloc(base, layout) };
    }
}

#[no_mangle]
pub extern "C" fn expf(x: f32) -> f32 {
    libm::expf(x)
}

#[no_mangle]
pub extern "C" fn log(x: f64) -> f64 {
    libm::log(x)
}

#[no_mangle]
pub extern "C" fn log10(x: f64) -> f64 {
    libm::log10(x)
}

#[no_mangle]
pub extern "C" fn logf(x: f32) -> f32 {
    libm::logf(x)
}

#[no_mangle]
pub extern "C" fn pow(x: f64, y: f64) -> f64 {
    libm::pow(x, y)
}

#[no_mangle]
pub unsafe extern "C" fn bsearch(
    key: *const c_void,
    base: *const c_void,
    nmemb: usize,
    size: usize,
    compar: Option<unsafe extern "C" fn(*const c_void, *const c_void) -> c_int>,
) -> *mut c_void {
    let Some(cmp) = compar else {
        return ptr::null_mut();
    };
    if base.is_null() || key.is_null() || size == 0 || nmemb == 0 {
        return ptr::null_mut();
    }
    let base_bytes = base.cast::<u8>();
    let mut lo = 0usize;
    let mut hi = nmemb;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let elem = unsafe { base_bytes.add(mid * size).cast::<c_void>() };
        let ord = unsafe { cmp(key, elem) };
        if ord < 0 {
            hi = mid;
        } else if ord > 0 {
            lo = mid + 1;
        } else {
            return elem.cast_mut();
        }
    }
    ptr::null_mut()
}

#[no_mangle]
pub unsafe extern "C" fn qsort(
    base: *mut c_void,
    nmemb: usize,
    size: usize,
    compar: Option<unsafe extern "C" fn(*const c_void, *const c_void) -> c_int>,
) {
    let Some(cmp) = compar else {
        return;
    };
    if base.is_null() || size == 0 || nmemb <= 1 {
        return;
    }
    let bytes = base.cast::<u8>();
    let mut swap_elem = |i: usize, j: usize| {
        if i == j {
            return;
        }
        unsafe {
            ptr::swap_nonoverlapping(bytes.add(i * size), bytes.add(j * size), size);
        }
    };

    // In-place heapsort: O(n log n) worst-case with O(1) stack depth.
    let mut start = nmemb / 2;
    while start > 0 {
        start -= 1;
        unsafe { sift_down(bytes, size, start, nmemb, cmp, &mut swap_elem) };
    }
    let mut end = nmemb;
    while end > 1 {
        end -= 1;
        swap_elem(0, end);
        unsafe { sift_down(bytes, size, 0, end, cmp, &mut swap_elem) };
    }
}

unsafe fn sift_down<F: FnMut(usize, usize)>(
    bytes: *mut u8,
    size: usize,
    mut root: usize,
    end: usize,
    cmp: unsafe extern "C" fn(*const c_void, *const c_void) -> c_int,
    swap_elem: &mut F,
) {
    loop {
        let child = root * 2 + 1;
        if child >= end {
            break;
        }
        let mut swap_idx = root;
        let p_swap = unsafe { bytes.add(swap_idx * size).cast::<c_void>() };
        let p_child = unsafe { bytes.add(child * size).cast::<c_void>() };
        if unsafe { cmp(p_swap, p_child) } < 0 {
            swap_idx = child;
        }
        let right = child + 1;
        if right < end {
            let p_swap2 = unsafe { bytes.add(swap_idx * size).cast::<c_void>() };
            let p_right = unsafe { bytes.add(right * size).cast::<c_void>() };
            if unsafe { cmp(p_swap2, p_right) } < 0 {
                swap_idx = right;
            }
        }
        if swap_idx == root {
            break;
        }
        swap_elem(root, swap_idx);
        root = swap_idx;
    }
}
