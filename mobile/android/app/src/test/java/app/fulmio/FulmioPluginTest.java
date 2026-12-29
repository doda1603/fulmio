package app.fulmio;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class FulmioPluginTest {

    @Test
    public void namesLeadNowhere() {
        assertEquals("_.._databases_x", FulmioPlugin.safeName("../../databases/x"));
        assertEquals("a_b_c.pdf", FulmioPlugin.safeName("a\\b:c.pdf"));
        assertEquals("Datei", FulmioPlugin.safeName(" .. "));
        assertEquals("Datei", FulmioPlugin.safeName(null));
        assertEquals("Plan 2027.csv", FulmioPlugin.safeName("Plan 2027.csv"));
    }

    @Test
    public void theEndingStays() {
        String name = FulmioPlugin.safeName("x".repeat(300) + ".pdf");
        assertEquals(120, name.length());
        assertEquals(".pdf", name.substring(116));
    }
}
