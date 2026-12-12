//go:build js && wasm

package main

func validateAPKArchiveBounds(reader *jsByteReadSeeker) error {
	return validateAPKArchiveBoundsReader(reader, reader.length)
}
