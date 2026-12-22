      PROGRAM FCALL
      INTEGER IARGC, IOS, N
      REAL ERF, ERFC, ETIME, DTIME, T(2)
      CHARACTER*16 ARG, VAL
      CALL GETARG(1, ARG)
      WRITE (*, '(A, I3, 3A)') 'args', IARGC(), ' [', ARG, ']'
      CALL GETENV('FCALL', VAL)
      WRITE (*, '(3A)') 'env [', VAL, ']'
      WRITE (*, '(A, 2F9.5)') 'erf', ERF(1.0), ERFC(1.0)
      WRITE (*, '(A, 2L2)') 'time', ETIME(T) .GE. 0.0, DTIME(T) .GE. 0.0
      READ (ARG, '(I4)', IOSTAT=IOS) N
      IF (IOS .NE. 0) CALL EXIT(99)
      CALL EXIT(N)
      END
