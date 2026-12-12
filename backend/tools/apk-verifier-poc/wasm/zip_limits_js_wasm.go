//go:build js && wasm

package main

import (
	"archive/zip"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
)

const (
	maxAPKZipEntries             = 10_000
	maxAPKZipEntryUncompressed   = 64 << 20
	maxAPKZipTotalUncompressed   = 128 << 20
	zipEndOfCentralDirectorySig  = 0x06054b50
	zip64EndOfCentralDirectory  = 0x06064b50
	zip64EndOfCentralDirectoryLocator = 0x07064b50
)

func zipEntryCount(reader io.ReaderAt, size int64) (uint64, error) {
	const eocdLength = 22
	const maxCommentLength = 65_535
	if size < eocdLength {
		return 0, errors.New("APK ZIP end record is missing")
	}

	tailLength := int64(eocdLength + maxCommentLength)
	if size < tailLength {
		tailLength = size
	}
	tail := make([]byte, int(tailLength))
	if _, err := reader.ReadAt(tail, size-tailLength); err != nil && err != io.EOF {
		return 0, fmt.Errorf("read APK ZIP end record: %w", err)
	}

	for offset := len(tail) - eocdLength; offset >= 0; offset-- {
		record := tail[offset:]
		if binary.LittleEndian.Uint32(record[:4]) != zipEndOfCentralDirectorySig {
			continue
		}
		commentLength := int(binary.LittleEndian.Uint16(record[20:22]))
		if offset+eocdLength+commentLength != len(tail) {
			continue
		}
		diskNumber := binary.LittleEndian.Uint16(record[4:6])
		centralDirectoryDisk := binary.LittleEndian.Uint16(record[6:8])
		entriesOnDisk := binary.LittleEndian.Uint16(record[8:10])
		totalEntries := binary.LittleEndian.Uint16(record[10:12])
		if diskNumber != 0 || centralDirectoryDisk != 0 || entriesOnDisk != totalEntries {
			return 0, errors.New("multi-disk APK ZIP archives are not supported")
		}
		if totalEntries != 0xffff {
			return uint64(totalEntries), nil
		}

		// ZIP64 locator must immediately precede the classic EOCD record.
		eocdAbsoluteOffset := size - tailLength + int64(offset)
		if eocdAbsoluteOffset < 20 {
			return 0, errors.New("ZIP64 locator is missing")
		}
		var locator [20]byte
		if _, err := reader.ReadAt(locator[:], eocdAbsoluteOffset-20); err != nil {
			return 0, errors.New("ZIP64 locator is truncated")
		}
		if binary.LittleEndian.Uint32(locator[:4]) != zip64EndOfCentralDirectoryLocator {
			return 0, errors.New("ZIP64 locator is invalid")
		}
		if binary.LittleEndian.Uint32(locator[4:8]) != 0 || binary.LittleEndian.Uint32(locator[16:20]) != 1 {
			return 0, errors.New("multi-disk ZIP64 APK archives are not supported")
		}
		zip64Offset := binary.LittleEndian.Uint64(locator[8:16])
		if zip64Offset > uint64(size) || uint64(size)-zip64Offset < 56 {
			return 0, errors.New("ZIP64 end record is out of bounds")
		}
		var zip64 [56]byte
		if _, err := reader.ReadAt(zip64[:], int64(zip64Offset)); err != nil {
			return 0, errors.New("ZIP64 end record is truncated")
		}
		if binary.LittleEndian.Uint32(zip64[:4]) != zip64EndOfCentralDirectory {
			return 0, errors.New("ZIP64 end record is invalid")
		}
		if binary.LittleEndian.Uint32(zip64[16:20]) != 0 || binary.LittleEndian.Uint32(zip64[20:24]) != 0 {
			return 0, errors.New("multi-disk ZIP64 APK archives are not supported")
		}
		entriesOnDisk64 := binary.LittleEndian.Uint64(zip64[24:32])
		totalEntries64 := binary.LittleEndian.Uint64(zip64[32:40])
		if entriesOnDisk64 != totalEntries64 {
			return 0, errors.New("multi-disk ZIP64 APK archives are not supported")
		}
		return totalEntries64, nil
	}
	return 0, errors.New("APK ZIP end record is invalid or missing")
}

func validateAPKArchiveBounds(reader *jsByteReadSeeker) error {
	entryCount, err := zipEntryCount(reader, reader.length)
	if err != nil {
		return err
	}
	if entryCount > maxAPKZipEntries {
		return fmt.Errorf("APK ZIP entry count %d exceeds the POC limit of %d", entryCount, maxAPKZipEntries)
	}

	archive, err := zip.NewReader(reader, reader.length)
	if err != nil {
		return fmt.Errorf("APK ZIP structure is invalid: %w", err)
	}
	if uint64(len(archive.File)) != entryCount {
		return errors.New("APK ZIP entry count does not match its central directory")
	}

	var totalUncompressed uint64
	for _, file := range archive.File {
		if file.Flags&1 != 0 {
			return errors.New("encrypted APK ZIP entries are not supported")
		}
		if file.UncompressedSize64 > maxAPKZipEntryUncompressed {
			return fmt.Errorf("APK ZIP entry %q exceeds the POC per-entry expanded-size limit", file.Name)
		}
		if file.UncompressedSize64 > maxAPKZipTotalUncompressed-totalUncompressed {
			return errors.New("APK ZIP total expanded size exceeds the POC limit")
		}
		if file.UncompressedSize64 > 0 && file.CompressedSize64 == 0 {
			return fmt.Errorf("APK ZIP entry %q has an invalid zero compressed size", file.Name)
		}
		totalUncompressed += file.UncompressedSize64
	}
	return nil
}
