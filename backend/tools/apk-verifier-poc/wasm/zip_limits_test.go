package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"testing"
)

func makeTestZip(t testing.TB) []byte {
	t.Helper()
	var output bytes.Buffer
	writer := zip.NewWriter(&output)
	entry, err := writer.Create("AndroidManifest.xml")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := entry.Write([]byte("test manifest")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return append([]byte(nil), output.Bytes()...)
}

func makeZIP64(t testing.TB, classic []byte) []byte {
	t.Helper()
	eocd := bytes.LastIndex(classic, []byte{0x50, 0x4b, 0x05, 0x06})
	if eocd < 0 || eocd+22 > len(classic) {
		t.Fatal("classic EOCD not found")
	}
	entriesOnDisk := binary.LittleEndian.Uint16(classic[eocd+8 : eocd+10])
	totalEntries := binary.LittleEndian.Uint16(classic[eocd+10 : eocd+12])
	centralSize := binary.LittleEndian.Uint32(classic[eocd+12 : eocd+16])
	centralOffset := binary.LittleEndian.Uint32(classic[eocd+16 : eocd+20])

	record := make([]byte, 56)
	binary.LittleEndian.PutUint32(record[0:4], zip64EndOfCentralDirectory)
	binary.LittleEndian.PutUint64(record[4:12], 44)
	binary.LittleEndian.PutUint16(record[12:14], 45)
	binary.LittleEndian.PutUint16(record[14:16], 45)
	binary.LittleEndian.PutUint64(record[24:32], uint64(entriesOnDisk))
	binary.LittleEndian.PutUint64(record[32:40], uint64(totalEntries))
	binary.LittleEndian.PutUint64(record[40:48], uint64(centralSize))
	binary.LittleEndian.PutUint64(record[48:56], uint64(centralOffset))

	locator := make([]byte, 20)
	binary.LittleEndian.PutUint32(locator[0:4], zip64EndOfCentralDirectoryLocator)
	binary.LittleEndian.PutUint64(locator[8:16], uint64(eocd))
	binary.LittleEndian.PutUint32(locator[16:20], 1)

	converted := make([]byte, 0, len(classic)+len(record)+len(locator))
	converted = append(converted, classic[:eocd]...)
	converted = append(converted, record...)
	converted = append(converted, locator...)
	converted = append(converted, classic[eocd:]...)
	newEOCD := eocd + len(record) + len(locator)
	binary.LittleEndian.PutUint16(converted[newEOCD+8:newEOCD+10], 0xffff)
	binary.LittleEndian.PutUint16(converted[newEOCD+10:newEOCD+12], 0xffff)
	binary.LittleEndian.PutUint32(converted[newEOCD+12:newEOCD+16], 0xffffffff)
	binary.LittleEndian.PutUint32(converted[newEOCD+16:newEOCD+20], 0xffffffff)
	return converted
}

func TestValidateAPKArchiveBoundsAcceptsClassicAndZIP64(t *testing.T) {
	classic := makeTestZip(t)
	if err := validateAPKArchiveBoundsReader(bytes.NewReader(classic), int64(len(classic))); err != nil {
		t.Fatalf("classic ZIP rejected: %v", err)
	}
	zip64 := makeZIP64(t, classic)
	if err := validateAPKArchiveBoundsReader(bytes.NewReader(zip64), int64(len(zip64))); err != nil {
		t.Fatalf("ZIP64 archive rejected: %v", err)
	}
}

func TestZipEntryCountRejectsTrailingBytesAfterEOCD(t *testing.T) {
	classic := makeTestZip(t)
	classic = append(classic, []byte("unexpected trailing data")...)
	if _, err := zipEntryCount(bytes.NewReader(classic), int64(len(classic))); err == nil {
		t.Fatal("expected trailing data after EOCD to be rejected")
	}
}

func TestZipEntryCountRejectsMultiDisk(t *testing.T) {
	classic := makeTestZip(t)
	eocd := bytes.LastIndex(classic, []byte{0x50, 0x4b, 0x05, 0x06})
	binary.LittleEndian.PutUint16(classic[eocd+4:eocd+6], 1)
	if _, err := zipEntryCount(bytes.NewReader(classic), int64(len(classic))); err == nil {
		t.Fatal("expected multi-disk archive to be rejected")
	}
}

func FuzzValidateAPKArchiveBounds(f *testing.F) {
	classic := makeTestZip(f)
	zip64 := makeZIP64(f, classic)
	f.Add(classic)
	f.Add(zip64)
	f.Add([]byte{})
	f.Add([]byte("not a zip archive"))

	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > maxAPKBytes {
			t.Skip()
		}
		_ = validateAPKArchiveBoundsReader(bytes.NewReader(data), int64(len(data)))
	})
}
