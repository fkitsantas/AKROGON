The two fonts here are subsets of Liberation Sans 2.1.5 (Regular and Bold), made by the command in scripts/make-pdf-fonts.mjs, so that the PDFs Akrogon makes print Latin
with all its accents, Greek and Cyrillic. They are licensed under the SIL Open Font License 1.1 (OFL-LICENSE.txt, next to this file), which also covers the subsets.
They are renamed (akrogon-sans-*) and their name tables are removed, because the licence reserves the name "Liberation" for unmodified fonts.
Their bytes are also in src/platform/pdf-font-data.ts, which is what the program reads (a file path is not reliable in a release); a test checks that the two agree.
