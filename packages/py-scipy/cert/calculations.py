import json
import numpy as np
from scipy import fft, linalg, signal, sparse, stats
from scipy.sparse import linalg as sla

rng = np.random.default_rng(20261224)
a = rng.standard_normal((150, 150))
s = a @ a.T / 150 + np.eye(150)
t = rng.standard_normal((300, 70))
y = rng.standard_normal(300)
z = rng.standard_normal((120, 120)) + 1j * rng.standard_normal((120, 120))
h = (z + z.conj().T) / 2
b = rng.standard_normal((150, 150))
x = rng.standard_normal(1000)
lap = sparse.diags([-1, 2.5, -1], [-1, 0, 1], shape=(200, 200), format="csc")


out = {
    "eigenvectors: numpy eigh 150x150, magnitudes": abs(np.linalg.eigh(s)[1]),
    "eigenvectors: scipy eigh evr 150x150, magnitudes": abs(linalg.eigh(s)[1]),
    "eigenvectors: scipy eigh evd 150x150, magnitudes": abs(linalg.eigh(s, driver="evd")[1]),
    "eigenvectors: scipy eig 150x150, magnitudes": np.sort(abs(linalg.eig(a)[1]), axis=None),
    "SVD: scipy svd gesdd 150x150, vector magnitudes": abs(linalg.svd(a)[0]),
    "QR: scipy qr 300x70, magnitudes": abs(linalg.qr(t, mode="economic")[1]),
    "QR: scipy qr with pivoting, magnitudes": abs(linalg.qr(t, mode="economic", pivoting=True)[1]),
    "Schur: scipy schur complex, sorted magnitudes": np.sort(abs(np.diag(linalg.schur(z)[0]))),
    "eigenvalues: numpy eigvalsh 150x150": np.linalg.eigvalsh(s),
    "eigenvalues: numpy eig 150x150, magnitudes": np.sort(abs(np.linalg.eig(a)[0])),
    "eigenvalues: scipy eigh 150x150": linalg.eigh(s)[0],
    "eigenvalues: scipy eigh, generalised": linalg.eigh(b + b.T, s, eigvals_only=True),
    "eigenvalues: scipy eigvals 150x150, magnitudes": np.sort(abs(linalg.eigvals(a))),
    "eigenvalues: scipy eigh complex 120x120": linalg.eigh(h, eigvals_only=True),
    "eigenvalues: scipy eigh_tridiagonal 200": linalg.eigh_tridiagonal(np.full(200, 2.0), np.full(199, -1.0), eigvals_only=True),
    "eigenvalues: scipy sparse eigsh, 4 largest": np.sort(sla.eigsh(lap, k=4, v0=np.ones(200), return_eigenvectors=False)),
    "SVD: numpy svd 150x150": np.linalg.svd(a, compute_uv=False),
    "SVD: scipy svd gesdd 300x70": linalg.svd(t, full_matrices=False)[1],
    "SVD: scipy svd gesvd 150x150": linalg.svd(a, lapack_driver="gesvd")[1],
    "SVD: scipy svdvals complex 120x120": linalg.svdvals(z),
    "SVD: scipy pinv 300x70": linalg.pinv(t),
    "least squares: numpy lstsq 300x70": np.linalg.lstsq(t, y, rcond=None)[0],
    "least squares: scipy lstsq gelsd": linalg.lstsq(t, y)[0],
    "least squares: scipy lstsq gelsy": linalg.lstsq(t, y, lapack_driver="gelsy")[0],
    "least squares: scipy lstsq gelss": linalg.lstsq(t, y, lapack_driver="gelss")[0],
    "solve: numpy solve 150x150": np.linalg.solve(s, y[:150]),
    "solve: scipy cho_solve 150x150": linalg.cho_solve(linalg.cho_factor(s), y[:150]),
    "solve: scipy sparse spsolve 200": sla.spsolve(lap, np.arange(200.0)),
    "solve: scipy expm 12x12": linalg.expm(s[:12, :12]).ravel(),
    "solve: scipy sqrtm 12x12": np.real(linalg.sqrtm(s[:12, :12])).ravel(),
    "FFT: numpy rfft 1000": abs(np.fft.rfft(x)),
    "FFT: scipy fft2 120x120": abs(fft.fft2(z)),
    "FFT: scipy dct 1000": fft.dct(x, norm="ortho"),
    "FFT: scipy welch": signal.welch(x)[1],
    "statistics: linregress": np.array(stats.linregress(t[:, 0], y)[:5]),
    "statistics: ttest_ind": np.array(stats.ttest_ind(x[:500], x[500:] + 0.1)),
    "statistics: kstest": np.array(stats.kstest(x, "norm")[:2]),
    "statistics: multivariate normal logpdf": stats.multivariate_normal(np.zeros(12), s[:12, :12]).logpdf(t[:, :12]),
    "statistics: gaussian_kde": stats.gaussian_kde(x)(np.linspace(-3, 3, 25)),
    "statistics: numpy cov 70x70": np.cov(t.T).ravel(),
}
print(json.dumps({k: [float(f) for f in np.ravel(v)[:: 1 + (np.size(v) - 1) // 60]] for k, v in out.items()}))
