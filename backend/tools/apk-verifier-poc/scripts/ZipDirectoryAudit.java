import java.io.File;
import java.util.Enumeration;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

public final class ZipDirectoryAudit {
    private ZipDirectoryAudit() {}

    public static void main(String[] args) throws Exception {
        if (args.length != 4) {
            System.err.println("usage: ZipDirectoryAudit <archive> <max-entries> <max-entry-expanded-bytes> <max-total-expanded-bytes>");
            System.exit(64);
        }

        long maxEntries = Long.parseLong(args[1]);
        long maxEntryExpanded = Long.parseLong(args[2]);
        long maxTotalExpanded = Long.parseLong(args[3]);
        long count = 0;
        long totalExpanded = 0;
        long largestEntry = 0;

        try (ZipFile archive = new ZipFile(new File(args[0]))) {
            Enumeration<? extends ZipEntry> entries = archive.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                long expanded = entry.getSize();
                if (expanded < 0) {
                    throw new IllegalArgumentException("entry has unknown expanded size: " + entry.getName());
                }
                count++;
                if (count > maxEntries) {
                    throw new IllegalArgumentException("entry count exceeds configured ceiling");
                }
                if (expanded > maxEntryExpanded) {
                    throw new IllegalArgumentException("entry expanded size exceeds configured ceiling");
                }
                if (expanded > maxTotalExpanded - totalExpanded) {
                    throw new IllegalArgumentException("total expanded size exceeds configured ceiling");
                }
                totalExpanded += expanded;
                largestEntry = Math.max(largestEntry, expanded);
            }
        }

        System.out.printf("java-zip-audit entries=%d totalExpanded=%d largestEntry=%d%n",
                count, totalExpanded, largestEntry);
    }
}
