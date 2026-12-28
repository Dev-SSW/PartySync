package github.partysync.account;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;
import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;
import static java.nio.file.StandardOpenOption.*;

/** Authoritative minimal erasure history on storage independent of the database. */
@Component
public class AccountErasureJournal {
    enum Source { SELF, ADMIN }
    enum Status { PENDING, COMMITTED, ABORTED }
    record Entry(long sequence, UUID account, Source source, Instant createdAt, Status status) {}
    record Snapshot(UUID stream, Instant floor, long retired, long retiredCommitted, List<Entry> entries) {
        long last() { return retired + entries.size(); }
    }

    private final Path directory;

    public AccountErasureJournal(@Value("${app.erasure.directory:}") String directory) {
        this.directory = directory.isBlank() ? null : Path.of(directory);
    }

    boolean enabled() { return directory != null; }

    Snapshot read() { return access(Function.identity()); }

    Entry start(UUID account, Source source) {
        return access(snapshot -> {
            var entry = new Entry(snapshot.last() + 1, account, source, Instant.now(), Status.PENDING);
            var entries = new ArrayList<>(snapshot.entries());
            entries.add(entry);
            write(new Snapshot(snapshot.stream(), snapshot.floor(), snapshot.retired(), snapshot.retiredCommitted(), entries));
            return entry;
        });
    }

    void finish(Entry entry, Status status) {
        access(snapshot -> {
            int index = Math.toIntExact(entry.sequence() - snapshot.retired() - 1);
            if (index < 0 || index >= snapshot.entries().size() || !snapshot.entries().get(index).equals(entry))
                throw invalid();
            var entries = new ArrayList<>(snapshot.entries());
            entries.set(index, new Entry(entry.sequence(), entry.account(), entry.source(), Instant.now(), status));
            write(new Snapshot(snapshot.stream(), snapshot.floor(), snapshot.retired(), snapshot.retiredCommitted(), entries));
            return null;
        });
    }

    Snapshot prune(Instant floor) {
        return access(snapshot -> {
            if (floor.isBefore(snapshot.floor()) || floor.isAfter(Instant.now()) ||
                snapshot.entries().stream().anyMatch(entry -> entry.status() == Status.PENDING)) throw invalid();
            int count = 0;
            long retiredCommitted = snapshot.retiredCommitted();
            for (var entry : snapshot.entries()) {
                if (!entry.createdAt().isBefore(floor)) break;
                if (entry.status() == Status.COMMITTED) retiredCommitted = entry.sequence();
                count++;
            }
            var pruned = new Snapshot(snapshot.stream(), floor, snapshot.retired() + count, retiredCommitted,
                snapshot.entries().subList(count, snapshot.entries().size()));
            write(pruned);
            return pruned;
        });
    }

    private synchronized <T> T access(Function<Snapshot, T> operation) {
        if (!enabled()) throw invalid();
        // A separate lock file survives the atomic replacement of the journal.
        try (var channel = FileChannel.open(directory.resolve("journal.lock"), CREATE, WRITE);
             var lock = channel.lock()) {
            var lines = Files.readAllLines(directory.resolve("journal.tsv"), StandardCharsets.UTF_8);
            var header = lines.getFirst().split("\t", -1);
            if (header.length != 6 || !header[0].equals("1")) throw invalid();
            long retired = Long.parseLong(header[3]), retiredCommitted = Long.parseLong(header[4]);
            long count = Long.parseLong(header[5]);
            if (retired < 0 || retiredCommitted < 0 || retiredCommitted > retired || count != lines.size() - 1L)
                throw invalid();
            var entries = new ArrayList<Entry>();
            for (var line : lines.subList(1, lines.size())) {
                var fields = line.split("\t", -1);
                if (fields.length != 5 || Long.parseLong(fields[0]) != retired + entries.size() + 1) throw invalid();
                entries.add(new Entry(Long.parseLong(fields[0]), UUID.fromString(fields[1]), Source.valueOf(fields[2]),
                    Instant.parse(fields[3]), Status.valueOf(fields[4])));
            }
            return operation.apply(new Snapshot(UUID.fromString(header[1]), Instant.parse(header[2]), retired,
                retiredCommitted, List.copyOf(entries)));
        } catch (IOException | IllegalArgumentException | java.time.DateTimeException | java.util.NoSuchElementException failure) {
            throw invalid();
        }
    }

    private void write(Snapshot snapshot) {
        var data = new StringBuilder("1\t").append(snapshot.stream()).append('\t').append(snapshot.floor())
            .append('\t').append(snapshot.retired()).append('\t').append(snapshot.retiredCommitted())
            .append('\t').append(snapshot.entries().size()).append('\n');
        for (var entry : snapshot.entries()) {
            data.append(entry.sequence()).append('\t').append(entry.account()).append('\t').append(entry.source())
                .append('\t').append(entry.createdAt()).append('\t').append(entry.status()).append('\n');
        }
        Path temporary = null;
        try {
            temporary = Files.createTempFile(directory, ".journal-", ".tmp");
            try (var file = FileChannel.open(temporary, WRITE, TRUNCATE_EXISTING)) {
                var bytes = ByteBuffer.wrap(data.toString().getBytes(StandardCharsets.UTF_8));
                while (bytes.hasRemaining()) file.write(bytes);
                file.force(true);
            }
            Files.move(temporary, directory.resolve("journal.tsv"), ATOMIC_MOVE, REPLACE_EXISTING);
            // Production uses Linux with a mount that provides durable fsync and atomic rename.
            if (!System.getProperty("os.name").startsWith("Windows")) {
                try (var parent = FileChannel.open(directory, READ)) { parent.force(true); }
            }
        } catch (IOException failure) {
            throw invalid();
        } finally {
            if (temporary != null) {
                try { Files.deleteIfExists(temporary); } catch (IOException ignored) { /* A stale temp file is never read. */ }
            }
        }
    }

    static IllegalStateException invalid() { return new IllegalStateException("Account erasure history is unavailable or inconsistent."); }
}
