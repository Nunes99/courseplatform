from fastapi import APIRouter

from .administration import router as administration_router
from .assessments import router as assessments_router
from .catalog import router as catalog_router
from .enrollments import router as enrollments_router
from .editorial import router as editorial_router
from .identity import router as identity_router
from .institutions import router as institutions_router
from .platform import router as platform_router
from .learning import router as learning_router


router = APIRouter()
router.include_router(identity_router)
router.include_router(catalog_router)
router.include_router(enrollments_router)
router.include_router(learning_router)
router.include_router(assessments_router)
router.include_router(administration_router)
router.include_router(editorial_router)
router.include_router(institutions_router)
router.include_router(platform_router)
