#define NMAX 8
      PROGRAM FIO
      INTEGER N, I, K, IOS, NREC, LDIR
      DOUBLE PRECISION V(NMAX), W, TOTAL
      COMPLEX*16 A, B
      CHARACTER*16 LABEL
      CHARACTER*32 LINE
      CHARACTER*64 DIR
#ifdef __wasm32__
      WRITE (*, '(A)') 'cpp wasm32'
#else
      WRITE (*, '(A)') 'cpp not wasm32'
#endif
      READ (*, *) N, (V(I), I = 1, N)
      READ (*, *) A, B
      READ (*, '(A)') LABEL
      READ (*, '(A)') DIR
      WRITE (*, '(A, I3, 8F9.3)') 'numbers', N, (V(I), I = 1, N)
      WRITE (*, '(3A)') 'label [', LABEL, ']'
      WRITE (*, '(A, 2F10.5)') 'a/b', A / B
      WRITE (*, '(A, 2F10.5)') 'b/a', B / A

      LDIR = INDEX(DIR, ' ') - 1
      OPEN (UNIT=10, FILE=DIR(1:LDIR) // '/fio-in.txt',
     +      STATUS='OLD', IOSTAT=IOS)
      WRITE (*, '(A, I4)') 'open iostat', IOS
      IF (IOS .NE. 0) STOP 'no input'
      NREC = 0
      TOTAL = 0
   10 READ (10, '(I4, F10.3)', END=20) K, W
      NREC = NREC + 1
      TOTAL = TOTAL + K * W
      GO TO 10
   20 CLOSE (10)
      WRITE (*, '(A, I3, F10.3)') 'file', NREC, TOTAL
      WRITE (LINE, '(A, I3.3, A, F9.3)') 'rec=', NREC, ' sum=', TOTAL
      WRITE (*, '(3A)') 'internal [', LINE, ']'

      OPEN (UNIT=11, FILE=DIR(1:LDIR) // '/fio-out.txt',
     +      STATUS='NEW', IOSTAT=IOS)
      WRITE (*, '(A, I4)') 'new iostat', IOS
      IF (IOS .NE. 0) STOP 'no output'
      DO 30 I = 1, N
         WRITE (11, '(I4, F10.3)') I, V(I)
   30 CONTINUE
      CLOSE (11)
      OPEN (UNIT=12, FILE='fio-open.txt')
      WRITE (12, '(2A)') 'still open: ', LABEL
      STOP 3
      END
