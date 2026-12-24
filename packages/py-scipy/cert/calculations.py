import json
import numpy as np
from scipy import fft, linalg, signal, sparse, stats
from scipy.sparse import linalg as sla

rng = np.random.default_rng(20261224)
a = rng.standard_normal((60, 60))
s = a @ a.T / 60 + np.eye(60)
t = rng.standard_normal((90, 12))
y = rng.standard_normal(90)
z = rng.standard_normal((40, 40)) + 1j * rng.standard_normal((40, 40))
h = (z + z.conj().T) / 2
b = rng.standard_normal((60, 60))
x = rng.standard_normal(1000)
lap = sparse.diags([-1, 2.5, -1], [-1, 0, 1], shape=(200, 200), format="csc")


out = {
    "eigenvalues: numpy eigvalsh 60x60": np.linalg.eigvalsh(s),
    "eigenvalues: numpy eig 60x60, magnitudes": np.sort(abs(np.linalg.eig(a)[0])),
    "eigenvalues: scipy eigh 60x60": linalg.eigh(s)[0],
    "eigenvalues: scipy eigh, generalised": linalg.eigh(b + b.T, s, eigvals_only=True),
    "eigenvalues: scipy eigvals 60x60, magnitudes": np.sort(abs(linalg.eigvals(a))),
    "eigenvalues: scipy eigh complex 40x40": linalg.eigh(h, eigvals_only=True),
    "eigenvalues: scipy eigh_tridiagonal 200": linalg.eigh_tridiagonal(np.full(200, 2.0), np.full(199, -1.0), eigvals_only=True),
    "eigenvalues: scipy sparse eigsh, 4 largest": np.sort(sla.eigsh(lap, k=4, v0=np.ones(200), return_eigenvectors=False)),
    "SVD: numpy svd 60x60": np.linalg.svd(a, compute_uv=False),
    "SVD: scipy svd gesdd 90x12": linalg.svd(t, full_matrices=False)[1],
    "SVD: scipy svd gesvd 60x60": linalg.svd(a, lapack_driver="gesvd")[1],
    "SVD: scipy svdvals complex 40x40": linalg.svdvals(z),
    "SVD: scipy pinv 90x12": linalg.pinv(t).ravel()[:60],
    "least squares: numpy lstsq 90x12": np.linalg.lstsq(t, y, rcond=None)[0],
    "least squares: scipy lstsq gelsd": linalg.lstsq(t, y)[0],
    "least squares: scipy lstsq gelsy": linalg.lstsq(t, y, lapack_driver="gelsy")[0],
    "least squares: scipy lstsq gelss": linalg.lstsq(t, y, lapack_driver="gelss")[0],
    "solve: numpy solve 60x60": np.linalg.solve(s, y[:60]),
    "solve: scipy cho_solve 60x60": linalg.cho_solve(linalg.cho_factor(s), y[:60]),
    "solve: scipy sparse spsolve 200": sla.spsolve(lap, np.arange(200.0)),
    "solve: scipy expm 12x12": linalg.expm(s[:12, :12]).ravel(),
    "solve: scipy sqrtm 12x12": np.real(linalg.sqrtm(s[:12, :12])).ravel(),
    "FFT: numpy rfft 1000": abs(np.fft.rfft(x)),
    "FFT: scipy fft2 40x40": abs(fft.fft2(z)).ravel()[:200],
    "FFT: scipy dct 1000": fft.dct(x, norm="ortho")[:200],
    "FFT: scipy welch": signal.welch(x)[1],
    "statistics: linregress": np.array(stats.linregress(t[:, 0], y)[:5]),
    "statistics: ttest_ind": np.array(stats.ttest_ind(x[:500], x[500:] + 0.1)),
    "statistics: kstest": np.array(stats.kstest(x, "norm")[:2]),
    "statistics: multivariate normal logpdf": stats.multivariate_normal(np.zeros(12), s[:12, :12]).logpdf(t),
    "statistics: gaussian_kde": stats.gaussian_kde(x)(np.linspace(-3, 3, 25)),
    "statistics: numpy cov 12x12": np.cov(t.T).ravel(),
}
print(json.dumps({k: [float(f) for f in np.ravel(v)[:60]] for k, v in out.items()}))
