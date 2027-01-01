package app.fulmio;

/** How much of the new version is here, in percent. */
interface Progress {
    void at(int percent);
}
