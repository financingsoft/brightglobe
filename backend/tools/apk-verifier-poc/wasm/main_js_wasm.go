//go:build js && wasm

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"syscall/js"

	"github.com/avast/apkverifier"
)

func failure(message string) any {
	return map[string]any{"verified": false, "error": message}
}

func fingerprint(raw []byte) string {
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func verify(_ js.Value, args []js.Value) any {
	if len(args) != 1 {
		return failure("expected one Uint8Array or ArrayBuffer argument")
	}
	reader, err := newJSByteReadSeeker(args[0])
	if err != nil {
		return failure(err.Error())
	}
	if err := validateAPKArchiveBounds(reader); err != nil {
		return failure(fmt.Sprintf("APK archive resource preflight failed: %v", err))
	}
	if _, err := reader.Seek(0, 0); err != nil {
		return failure("could not rewind APK after archive preflight")
	}
	result, err := apkverifier.VerifyReader(reader, nil)
	if err != nil {
		return failure(fmt.Sprintf("APK signature verification failed: %v", err))
	}
	if result.SigningBlockResult != nil && result.SigningBlockResult.ContainsErrors() {
		return failure("APK signature verifier returned structural verification errors")
	}
	if len(result.SignerCerts) == 0 {
		return failure("APK signature verification produced no signer certificates")
	}
	signers := make([]any, 0)
	for _, group := range result.SignerCerts {
		for _, cert := range group {
			if cert == nil || len(cert.Raw) == 0 {
				return failure("APK signature verification produced an empty signer certificate")
			}
			signers = append(signers, fingerprint(cert.Raw))
		}
	}
	if len(signers) == 0 {
		return failure("APK signature verification produced no usable signer certificates")
	}
	lineage := make([]any, 0)
	if result.SigningBlockResult != nil && result.SigningBlockResult.SigningLineage != nil {
		for _, node := range result.SigningBlockResult.SigningLineage.Nodes {
			if node == nil || node.SigningCert == nil || len(node.SigningCert.Raw) == 0 {
				return failure("APK signer lineage contains an invalid certificate")
			}
			lineage = append(lineage, fingerprint(node.SigningCert.Raw))
		}
	}
	if len(lineage) > 0 {
		last := lineage[len(lineage)-1].(string)
		currentSignerFound := false
		for _, signer := range signers {
			if signer == last {
				currentSignerFound = true
				break
			}
		}
		if !currentSignerFound {
			return failure("APK signer lineage does not terminate at the verified current signer")
		}
	}
	return map[string]any{
		"verified": true,
		"signatureSchemeId": result.SigningSchemeId,
		"signerFingerprintsSha256": signers,
		"signerLineageSha256": lineage,
		"proofOfRotationVerified": len(lineage) >= 2,
	}
}

func main() {
	api := js.Global().Get("Object").New()
	api.Set("verify", js.FuncOf(verify))
	js.Global().Set("GlobeApkVerifier", api)
	ready := js.Global().Get("__GlobeApkVerifierReady")
	if ready.Type() == js.TypeFunction {
		ready.Invoke()
		js.Global().Set("__GlobeApkVerifierReady", js.Undefined())
	}
	select {}
}
