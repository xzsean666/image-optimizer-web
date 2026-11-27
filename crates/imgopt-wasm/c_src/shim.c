#include <stdarg.h>
#include <stddef.h>
#include <stdio.h>

FILE *const stderr = (FILE *)0;

int fprintf(FILE *stream, const char *format, ...) {
    (void)stream;
    (void)format;
    return 0;
}

int snprintf(char *str, size_t size, const char *format, ...) {
    (void)format;
    if (str != NULL && size > 0) {
        str[0] = '\0';
    }
    return 0;
}

size_t fwrite(const void *ptr, size_t size, size_t nmemb, FILE *stream) {
    (void)ptr;
    (void)size;
    (void)stream;
    return nmemb;
}
