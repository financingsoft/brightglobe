//go:build js && wasm

package main

import (
	"errors"
	"fmt"
	"io"
	"syscall/js"
)

const maxAPKBytes = 32 << 20

type jsByteReadSeeker struct {
	bytes js.Value
	length int64
	offset int64
}

func newJSByteReadSeeker(value js.Value) (*jsByteReadSeeker, error) {
	uint8Array := js.Global().Get("Uint8Array")
	if value.InstanceOf(js.Global().Get("ArrayBuffer")) {
		value = uint8Array.New(value)
	} else if !value.InstanceOf(uint8Array) {
		return nil, errors.New("APK input must be a Uint8Array or ArrayBuffer")
	}
	length := value.Get("byteLength").Int()
	if length <= 0 {
		return nil, errors.New("APK input is empty")
	}
	if length > maxAPKBytes {
		return nil, fmt.Errorf("APK exceeds the %d-byte POC limit", maxAPKBytes)
	}
	return &jsByteReadSeeker{bytes: value, length: int64(length)}, nil
}

func (r *jsByteReadSeeker) Read(destination []byte) (int, error) {
	if len(destination) == 0 {
		return 0, nil
	}
	if r.offset >= r.length {
		return 0, io.EOF
	}
	count := int64(len(destination))
	if remaining := r.length - r.offset; count > remaining {
		count = remaining
	}
	view := r.bytes.Call("subarray", int(r.offset), int(r.offset+count))
	copied := js.CopyBytesToGo(destination[:int(count)], view)
	r.offset += int64(copied)
	if copied != int(count) {
		return copied, io.ErrUnexpectedEOF
	}
	return copied, nil
}

func (r *jsByteReadSeeker) ReadAt(destination []byte, offset int64) (int, error) {
	if offset < 0 {
		return 0, errors.New("negative read offset")
	}
	if len(destination) == 0 {
		return 0, nil
	}
	if offset >= r.length {
		return 0, io.EOF
	}
	count := int64(len(destination))
	if remaining := r.length - offset; count > remaining {
		count = remaining
	}
	view := r.bytes.Call("subarray", int(offset), int(offset+count))
	copied := js.CopyBytesToGo(destination[:int(count)], view)
	if copied != int(count) {
		return copied, io.ErrUnexpectedEOF
	}
	if copied < len(destination) {
		return copied, io.EOF
	}
	return copied, nil
}

func (r *jsByteReadSeeker) Seek(offset int64, whence int) (int64, error) {
	var next int64
	switch whence {
	case io.SeekStart:
		next = offset
	case io.SeekCurrent:
		next = r.offset + offset
	case io.SeekEnd:
		next = r.length + offset
	default:
		return r.offset, errors.New("invalid seek origin")
	}
	if next < 0 {
		return r.offset, errors.New("negative seek position")
	}
	r.offset = next
	return next, nil
}
